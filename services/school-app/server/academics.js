/* Homework, exams, marks and publishing results. Marks stay private until the exam is published. */
import { ApiError, bad, text, whole, date, today } from "./util.js";
import { can, allowed, teaches, audit } from "./access.js";
import { notify } from "./notify.js";

const one = async (q, sql, params) => (await q(sql, params))[0];
const className = (v) => text(v, "Class", { max: 12 }).replace(/^class\s*/i, "");
const sectionName = (v) => text(v, "Section", { required: false, max: 8 }).toUpperCase();

/* "A1:91, B:60, E:0" becomes bands from the highest down. */
export function parseScale(value) {
  const bands = String(value).split(",").map((part) => {
    const [name, min] = part.split(":").map((s) => s.trim());
    if (!name || name.length > 4 || !/^\d{1,3}$/.test(min || "") || Number(min) > 100) throw bad("Grades look like A:80, B:60, C:40, E:0.");
    return { name, min: Number(min) };
  }).sort((a, b) => b.min - a.min);
  if (bands.length > 15 || bands.at(-1).min !== 0) throw bad("The lowest grade must start at 0.");
  return bands;
}

/* Total, percentage and grade from one student's subject rows. */
function summarise(rows, scale) {
  // Rounded, so 0.1 + 0.2 shows as 0.3.
  const total = Math.round(rows.reduce((t, r) => t + (r.score || 0), 0) * 100) / 100;
  const max = rows.reduce((t, r) => t + r.max_marks, 0);
  const percent = max ? Math.round((total / max) * 1000) / 10 : 0;
  return { subjects: rows, total, max, percent, grade: scale.find((b) => percent >= b.min).name };
}

export async function resultFor(q, schoolId, examId, studentId) {
  const scale = parseScale((await one(q, "SELECT grade_scale FROM schools WHERE id=$1", [schoolId])).grade_scale);
  const rows = await q(`SELECT s.subject, s.max_marks, m.score, m.absent FROM exam_subjects s
    LEFT JOIN marks m ON m.exam_id = s.exam_id AND m.subject = s.subject AND m.student_id = $2
    WHERE s.exam_id = $1 AND s.school_id = $3 ORDER BY s.subject`, [examId, studentId, schoolId]);
  return summarise(rows, scale);
}

/* Teachers may write only for their own classes; owner and principal for any. Office staff only read. */
async function mayWrite(q, user, target) {
  if (allowed(user.role).academics) return;
  if (user.role !== "teacher" || !(await teaches(q, user))(target)) throw new ApiError(403, "Only the class teacher or principal can do this.");
}
const visible = async (q, user, rows) => (user.role === "teacher" ? rows.filter(await teaches(q, user)) : rows);
const studentsOf = (q, schoolId, cls, section) =>
  q("SELECT id, name, cls, section FROM students WHERE school_id=$1 AND cls=$2 AND ($3 = '' OR section=$3) AND active ORDER BY name, id", [schoolId, cls, section]);

/*
 * Exams that have been held but not published: how many marks are still missing, in which subjects,
 * and who teaches the class. missing = 0 means the results are ready to publish.
 */
export async function pendingMarks(q, user) {
  const school = user.school_id;
  const held = await visible(q, user, await q("SELECT id, name, cls, section, date FROM exams WHERE school_id=$1 AND published_at IS NULL AND date <= $2 ORDER BY date, id LIMIT 30", [school, today()]));
  if (!held.length) return [];
  const teachers = await q("SELECT c.cls, c.section, u.name FROM teacher_classes c JOIN users u ON u.id = c.user_id WHERE c.school_id=$1 AND u.active ORDER BY u.name", [school]);
  const list = [];
  for (const exam of held) {
    const students = await studentsOf(q, school, exam.cls, exam.section);
    if (!students.length) continue;
    const subjects = await q("SELECT subject FROM exam_subjects WHERE exam_id=$1 AND school_id=$2 ORDER BY subject", [exam.id, school]);
    const entered = new Set((await q("SELECT student_id, subject FROM marks WHERE exam_id=$1 AND school_id=$2", [exam.id, school])).map((m) => `${m.student_id}|${m.subject}`));
    const gaps = subjects.map((x) => ({ subject: x.subject, n: students.filter((s) => !entered.has(`${s.id}|${x.subject}`)).length })).filter((g) => g.n);
    list.push({ ...exam, missing: gaps.reduce((t, g) => t + g.n, 0), subjects: gaps.map((g) => g.subject),
      teachers: [...new Set(teachers.filter((t) => t.cls === exam.cls && (!t.section || !exam.section || t.section === exam.section)).map((t) => t.name))] });
  }
  return list;
}

export function academicRoutes(api, { db }) {
  /* ---------- homework ---------- */
  api.get("/homework", async (req, res) => {
    const rows = await db.query(`SELECT h.id, h.cls, h.section, h.subject, h.title, h.details, h.due_date, u.name AS who FROM homework h
      LEFT JOIN users u ON u.id = h.created_by WHERE h.school_id=$1 AND NOT h.withdrawn ORDER BY h.id DESC LIMIT 100`, [req.user.school_id]);
    res.json(await visible(db.query, req.user, rows));
  });
  api.post("/homework", async (req, res) => {
    const b = req.body;
    const target = { cls: className(b.cls), section: sectionName(b.section) };
    await mayWrite(db.query, req.user, target);
    const subject = text(b.subject, "Subject", { max: 60 });
    const title = text(b.title, "Homework", { max: 150 });
    const due = date(b.due_date, "Due date");
    if (due < today()) throw bad("The due date has passed.");
    await db.tx(async (q) => {
      const { id } = await one(q, "INSERT INTO homework (school_id, cls, section, subject, title, details, due_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
        [req.user.school_id, target.cls, target.section, subject, title, text(b.details, "Details", { required: false, max: 1000 }), due, req.user.id]);
      await notify(q, req.user.school_id, (await studentsOf(q, req.user.school_id, target.cls, target.section)).map((s) => s.id), "homework", `${subject} homework: ${title}`);
      await audit(q, req.user, "homework.published", "homework", id, { ...target, subject, title });
    });
    res.json({ ok: true });
  });
  api.post("/homework/:id/withdraw", async (req, res) => {
    const id = whole(req.params.id, "Homework", { min: 1 });
    const h = await one(db.query, "SELECT cls, section FROM homework WHERE id=$1 AND school_id=$2", [id, req.user.school_id]);
    if (!h) throw new ApiError(404, "Homework not found.");
    await mayWrite(db.query, req.user, h);
    await db.query("UPDATE homework SET withdrawn=TRUE WHERE id=$1 AND school_id=$2", [id, req.user.school_id]);
    await audit(db.query, req.user, "homework.withdrawn", "homework", id);
    res.json({ ok: true });
  });

  /* ---------- exams and marks ---------- */
  const findExam = async (q, req, lock = "") => {
    const exam = await one(q, `SELECT * FROM exams WHERE id=$1 AND school_id=$2 ${lock}`, [whole(req.params.id, "Exam", { min: 1 }), req.user.school_id]);
    if (!exam || !(await visible(q, req.user, [exam])).length) throw new ApiError(404, "Exam not found.");
    return exam;
  };
  api.get("/exams", async (req, res) => {
    const rows = await db.query("SELECT id, name, cls, section, date, published_at FROM exams WHERE school_id=$1 ORDER BY date DESC, id DESC", [req.user.school_id]);
    res.json(await visible(db.query, req.user, rows));
  });
  api.get("/exams/pending", async (req, res) => res.json(await pendingMarks(db.query, req.user)));
  /* A printable report card for every student of a published exam. */
  api.get("/exams/:id/report-cards", async (req, res) => {
    const exam = await findExam(db.query, req);
    if (!exam.published_at) throw bad("Publish the results first, then print the report cards.");
    const id = req.user.school_id;
    const school = await one(db.query, "SELECT name, address, phone, academic_year, grade_scale FROM schools WHERE id=$1", [id]);
    const scale = parseScale(school.grade_scale);
    const students = await db.query("SELECT id, name, cls, section, parent, admission_no FROM students WHERE school_id=$1 AND cls=$2 AND ($3 = '' OR section=$3) AND active ORDER BY name, id", [id, exam.cls, exam.section]);
    const subjects = await db.query("SELECT subject, max_marks FROM exam_subjects WHERE exam_id=$1 AND school_id=$2 ORDER BY subject", [exam.id, id]);
    const marks = new Map((await db.query("SELECT student_id, subject, score, absent FROM marks WHERE exam_id=$1 AND school_id=$2", [exam.id, id])).map((m) => [`${m.student_id}|${m.subject}`, m]));
    // Indian school years start in April.
    const year = Number(exam.date.slice(0, 4)) - (Number(exam.date.slice(5, 7)) < 4 ? 1 : 0);
    const since = `${year}-04-01`;
    const attended = new Map((await db.query(`SELECT student_id, count(*)::int AS days, count(*) FILTER (WHERE present)::int AS present FROM attendance
      WHERE school_id=$1 AND date >= $2 AND date <= $3 GROUP BY student_id`, [id, since, exam.date])).map((a) => [a.student_id, a]));
    const cards = students.filter((s) => subjects.some((x) => marks.has(`${s.id}|${x.subject}`))).map((s) => {
      const rows = subjects.map((x) => ({ ...x, score: marks.get(`${s.id}|${x.subject}`)?.score ?? null, absent: Boolean(marks.get(`${s.id}|${x.subject}`)?.absent) }));
      const a = attended.get(s.id);
      return { ...s, ...summarise(rows, scale), attendance: a ? { present: a.present, days: a.days } : null };
    });
    const { grade_scale: _, ...header } = school;
    res.json({ school: header, exam, since, cards });
  });
  /* subjects: "Maths:100, English:50" */
  api.post("/exams", can("academics"), async (req, res) => {
    const b = req.body;
    const subjects = String(b.subjects || "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => {
      const [name, max = "100"] = s.split(":").map((x) => x.trim());
      return [text(name, "Subject", { max: 60 }), whole(max, "Maximum marks", { min: 1, max: 1000 })];
    });
    if (!subjects.length || subjects.length > 20 || new Set(subjects.map((s) => s[0].toLowerCase())).size !== subjects.length) throw bad("List each subject once, for example Maths:100, English:50.");
    await db.tx(async (q) => {
      const { id } = await one(q, "INSERT INTO exams (school_id, name, cls, section, date) VALUES ($1,$2,$3,$4,$5) RETURNING id",
        [req.user.school_id, text(b.name, "Exam name", { max: 80 }), className(b.cls), sectionName(b.section), date(b.date, "Exam date")]);
      for (const [subject, max] of subjects) await q("INSERT INTO exam_subjects (school_id, exam_id, subject, max_marks) VALUES ($1,$2,$3,$4)", [req.user.school_id, id, subject, max]);
      await audit(q, req.user, "exam.created", "exam", id, { name: b.name, cls: b.cls });
    });
    res.json({ ok: true });
  });
  api.get("/exams/:id", async (req, res) => {
    const exam = await findExam(db.query, req);
    res.json({
      exam,
      subjects: await db.query("SELECT subject, max_marks FROM exam_subjects WHERE exam_id=$1 AND school_id=$2 ORDER BY subject", [exam.id, req.user.school_id]),
      students: (await studentsOf(db.query, req.user.school_id, exam.cls, exam.section)).map(({ id, name }) => ({ id, name })),
      marks: await db.query("SELECT student_id, subject, score, absent FROM marks WHERE exam_id=$1 AND school_id=$2", [exam.id, req.user.school_id]),
    });
  });
  /* marks: [{ student_id, subject, score }] where score is a number, "AB" for absent, or "" to clear. */
  api.put("/exams/:id/marks", async (req, res) => {
    const list = req.body.marks;
    if (!Array.isArray(list) || !list.length || list.length > 5000) throw bad("Enter some marks first.");
    const reason = text(req.body.reason, "Reason", { required: false, max: 200 });
    const changed = await db.tx(async (q) => {
      const exam = await findExam(q, req, "FOR UPDATE");
      await mayWrite(q, req.user, exam);
      if (exam.published_at) {
        if (!allowed(req.user.role).academics) throw new ApiError(403, "Results are published. Ask the principal to change them.");
        if (!reason) throw new ApiError(409, "Results are published. Give a reason for the change.");
      }
      const max = new Map((await q("SELECT subject, max_marks FROM exam_subjects WHERE exam_id=$1 AND school_id=$2", [exam.id, req.user.school_id])).map((s) => [s.subject, s.max_marks]));
      const students = new Map((await studentsOf(q, req.user.school_id, exam.cls, exam.section)).map((s) => [s.id, s.name]));
      const before = new Map((await q("SELECT student_id, subject, score, absent FROM marks WHERE exam_id=$1 AND school_id=$2", [exam.id, req.user.school_id]))
        .map((m) => [`${m.student_id}|${m.subject}`, m.absent ? "AB" : String(m.score)]));
      const changes = [];
      for (const m of list) {
        if (!students.has(m.student_id) || !max.has(m.subject)) throw bad("A student or subject does not belong to this exam.");
        const raw = String(m.score ?? "").trim().toUpperCase();
        const absent = raw === "AB";
        // Plain numbers only: Number() would also read "0x10" as 16.
        const score = raw === "" || absent ? null : /^(\d+(\.\d*)?|\.\d+)$/.test(raw) ? Number(raw) : NaN;
        if (score !== null && !(score >= 0 && score <= max.get(m.subject))) throw bad(`${students.get(m.student_id)}, ${m.subject}: marks must be from 0 to ${max.get(m.subject)}, or AB.`);
        const key = `${m.student_id}|${m.subject}`;
        const value = absent ? "AB" : score === null ? "" : String(score);
        if ((before.get(key) ?? "") === value) continue;
        if (value === "" && exam.published_at) throw bad("A published mark cannot be left empty.");
        changes.push({ student: m.student_id, subject: m.subject, from: before.get(key) ?? "", to: value });
        if (value === "") await q("DELETE FROM marks WHERE exam_id=$1 AND student_id=$2 AND subject=$3 AND school_id=$4", [exam.id, m.student_id, m.subject, req.user.school_id]);
        else await q(`INSERT INTO marks (school_id, exam_id, student_id, subject, score, absent) VALUES ($1,$2,$3,$4,$5,$6)
          ON CONFLICT (exam_id, student_id, subject) DO UPDATE SET score=excluded.score, absent=excluded.absent`, [req.user.school_id, exam.id, m.student_id, m.subject, score, absent]);
      }
      if (changes.length) {
        await audit(q, req.user, exam.published_at ? "marks.corrected" : "marks.entered", "exam", exam.id, exam.published_at ? { reason, changes } : { count: changes.length });
        if (exam.published_at) await notify(q, req.user.school_id, [...new Set(changes.map((c) => c.student))], "result", `${exam.name} result was corrected`);
      }
      return changes.length;
    });
    res.json({ changed });
  });
  api.post("/exams/:id/publish", can("academics"), async (req, res) => {
    await db.tx(async (q) => {
      const exam = await findExam(q, req, "FOR UPDATE");
      if (exam.published_at) throw new ApiError(409, "Already published.");
      const students = await studentsOf(q, req.user.school_id, exam.cls, exam.section);
      if (!students.length) throw bad("There are no students in this class.");
      const subjects = await q("SELECT subject FROM exam_subjects WHERE exam_id=$1 AND school_id=$2", [exam.id, req.user.school_id]);
      const entered = new Set((await q("SELECT student_id, subject FROM marks WHERE exam_id=$1 AND school_id=$2", [exam.id, req.user.school_id])).map((m) => `${m.student_id}|${m.subject}`));
      const missing = students.flatMap((s) => subjects.filter((x) => !entered.has(`${s.id}|${x.subject}`)).map((x) => `${s.name} (${x.subject})`));
      if (missing.length) throw bad(`${missing.length} mark(s) missing: ${missing.slice(0, 5).join(", ")}. Use AB for absent.`);
      await q("UPDATE exams SET published_at = now(), published_by = $1 WHERE id=$2", [req.user.id, exam.id]);
      await notify(q, req.user.school_id, students.map((s) => s.id), "result", `${exam.name} result is out`);
      await audit(q, req.user, "results.published", "exam", exam.id, { name: exam.name, students: students.length });
    });
    res.json({ ok: true });
  });
}
