/* Homework, exams, marks and publishing results. Marks stay private until the exam is published. */
import { ApiError, bad, text, whole, oneOf, date, today } from "./util.js";
import { KINDS } from "./final.js";
import { can, allowed, teaches, audit } from "./access.js";
import { notify } from "./notify.js";
import { filesBy } from "./files.js";
import { seatFinder } from "./seating.js";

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
/* One class ({ cls, section }) or a list of them ({ classes }). */
function targets(b) {
  const list = Array.isArray(b.classes) ? b.classes : [b];
  if (!list.length || list.length > 60) throw bad("Choose at least one class.");
  const out = list.map((c) => ({ cls: className(c?.cls), section: sectionName(c?.section) }));
  return [...new Map(out.map((c) => [`${c.cls}|${c.section}`, c])).values()];
}
const studentsOf = (q, schoolId, cls, section) =>
  q("SELECT id, name, cls, section FROM students WHERE school_id=$1 AND cls=$2 AND ($3 = '' OR section=$3) AND active ORDER BY name, id", [schoolId, cls, section]);

/* Who teaches which subject. An empty section means every section of that class. */
const assignments = (q, school) => q(`SELECT a.id, a.cls, a.section, a.subject, a.user_id, u.name FROM subject_teachers a JOIN users u ON u.id = a.user_id
  WHERE a.school_id=$1 AND u.active ORDER BY a.cls, a.section, a.subject`, [school]);
const assigned = (a, student, subject) => a.cls === student.cls && (!a.section || a.section === student.section) && a.subject.toLowerCase() === subject.toLowerCase();

/*
 * What one person may do with marks. A teacher gets every subject for the classes they are class teacher of,
 * and otherwise only the subjects they are assigned to. Everyone else sees all of them.
 */
async function markRights(q, user) {
  const list = await assignments(q, user.school_id);
  const classTeacher = user.role === "teacher" ? await teaches(q, user) : () => true;
  const mine = (student, subject) => user.role !== "teacher" || classTeacher(student) || list.some((a) => a.user_id === user.id && assigned(a, student, subject));
  return { list, classTeacher, mine };
}

/*
 * Exams that have been held but not published: how many marks are still missing, in which subjects,
 * and who teaches the class. missing = 0 means the results are ready to publish.
 */
export async function pendingMarks(q, user) {
  const school = user.school_id;
  const held = await q("SELECT id, name, cls, section, date FROM exams WHERE school_id=$1 AND published_at IS NULL AND date <= $2 ORDER BY date, id LIMIT 60", [school, today()]);
  if (!held.length) return [];
  const rights = await markRights(q, user);
  const classTeachers = await q("SELECT c.cls, c.section, u.id, u.name FROM teacher_classes c JOIN users u ON u.id = c.user_id WHERE c.school_id=$1 AND u.active ORDER BY u.name", [school]);
  const list = [];
  for (const exam of held) {
    const students = await studentsOf(q, school, exam.cls, exam.section);
    const subjects = await q("SELECT subject FROM exam_subjects WHERE exam_id=$1 AND school_id=$2 ORDER BY subject", [exam.id, school]);
    if (!students.some((s) => subjects.some((x) => rights.mine(s, x.subject)))) continue;
    const entered = new Set((await q("SELECT student_id, subject FROM marks WHERE exam_id=$1 AND school_id=$2", [exam.id, school])).map((m) => `${m.student_id}|${m.subject}`));
    const gaps = subjects.map(({ subject }) => {
      const left = students.filter((s) => rights.mine(s, subject) && !entered.has(`${s.id}|${subject}`));
      // The subject teacher of each child still missing; if nobody is assigned, the class teacher.
      const own = left.flatMap((s) => rights.list.filter((a) => assigned(a, s, subject)).map((a) => ({ id: a.user_id, name: a.name })));
      const fallback = classTeachers.filter((t) => left.some((s) => t.cls === s.cls && (!t.section || t.section === s.section)));
      const people = own.length ? own : fallback;
      return { subject, n: left.length, teachers: [...new Set(people.map((p) => p.name))], staff: [...new Set(people.map((p) => p.id))], assigned: own.length > 0 };
    }).filter((g) => g.n);
    // A teacher is only shown work that is theirs; the office also sees exams that are ready to publish.
    if (!gaps.length && user.role === "teacher") continue;
    list.push({ ...exam, gaps, missing: gaps.reduce((t, g) => t + g.n, 0), subjects: gaps.map((g) => g.subject), teachers: [...new Set(gaps.flatMap((g) => g.teachers))] });
  }
  return list;
}

export function academicRoutes(api, { db }) {
  /* ---------- homework ---------- */
  api.get("/homework", async (req, res) => {
    const rows = await db.query(`SELECT h.id, h.cls, h.section, h.subject, h.title, h.details, h.due_date, u.name AS who FROM homework h
      LEFT JOIN users u ON u.id = h.created_by WHERE h.school_id=$1 AND NOT h.withdrawn ORDER BY h.id DESC LIMIT 100`, [req.user.school_id]);
    const list = await visible(db.query, req.user, rows);
    const files = await filesBy(db.query, req.user.school_id, "homework", list.map((h) => h.id));
    res.json(list.map((h) => ({ ...h, files: files(h.id) })));
  });
  api.post("/homework", async (req, res) => {
    const b = req.body;
    const target = { cls: className(b.cls), section: sectionName(b.section) };
    await mayWrite(db.query, req.user, target);
    const subject = text(b.subject, "Subject", { max: 60 });
    const title = text(b.title, "Homework", { max: 150 });
    const due = date(b.due_date, "Due date");
    if (due < today()) throw bad("The due date has passed.");
    const made = await db.tx(async (q) => {
      const { id } = await one(q, "INSERT INTO homework (school_id, cls, section, subject, title, details, due_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
        [req.user.school_id, target.cls, target.section, subject, title, text(b.details, "Details", { required: false, max: 1000 }), due, req.user.id]);
      await notify(q, req.user.school_id, (await studentsOf(q, req.user.school_id, target.cls, target.section)).map((s) => s.id), "homework", `${subject} homework: ${title}`);
      await audit(q, req.user, "homework.published", "homework", id, { ...target, subject, title });
      return id;
    });
    res.json({ ok: true, id: made });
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

  /* ---------- who teaches what ---------- */
  api.get("/subject-teachers", can("academics"), async (req, res) => res.json({
    list: await assignments(db.query, req.user.school_id),
    teachers: await db.query("SELECT id, name FROM users WHERE school_id=$1 AND role='teacher' AND active ORDER BY name", [req.user.school_id]),
  }));
  /* classes: [{ cls, section }]. Giving a subject to someone else replaces the earlier teacher. */
  api.post("/subject-teachers", can("academics"), async (req, res) => {
    const school = req.user.school_id;
    const userId = whole(req.body.user_id, "Teacher", { min: 1 });
    const subject = text(req.body.subject, "Subject", { max: 60 });
    const classes = targets(req.body);
    await db.tx(async (q) => {
      if (!(await one(q, "SELECT 1 FROM users WHERE id=$1 AND school_id=$2 AND role='teacher' AND active", [userId, school]))) throw new ApiError(404, "Teacher not found.");
      for (const c of classes) {
        await q("DELETE FROM subject_teachers WHERE school_id=$1 AND cls=$2 AND section=$3 AND lower(subject)=lower($4)", [school, c.cls, c.section, subject]);
        await q("INSERT INTO subject_teachers (school_id, cls, section, subject, user_id) VALUES ($1,$2,$3,$4,$5)", [school, c.cls, c.section, subject, userId]);
      }
      await audit(q, req.user, "subjects.assigned", "user", userId, { subject, classes: classes.map((c) => c.cls + (c.section && `-${c.section}`)) });
    });
    res.json({ ok: true });
  });
  api.post("/subject-teachers/:id/remove", can("academics"), async (req, res) => {
    const id = whole(req.params.id, "Subject teacher", { min: 1 });
    const rows = await db.query("DELETE FROM subject_teachers WHERE id=$1 AND school_id=$2 RETURNING user_id, subject", [id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "Not found.");
    await audit(db.query, req.user, "subjects.removed", "user", rows[0].user_id, { subject: rows[0].subject });
    res.json({ ok: true });
  });

  /* ---------- exams and marks ---------- */
  const findExam = async (q, req, lock = "") => {
    const exam = await one(q, `SELECT * FROM exams WHERE id=$1 AND school_id=$2 ${lock}`, [whole(req.params.id, "Exam", { min: 1 }), req.user.school_id]);
    if (!exam || !(await seen(q, req.user, [exam])).length) throw new ApiError(404, "Exam not found.");
    return exam;
  };
  /* The exams a person has something to do with. */
  const seen = async (q, user, exams) => {
    if (user.role !== "teacher") return exams;
    const rights = await markRights(q, user);
    const out = [];
    for (const exam of exams) {
      if (rights.classTeacher(exam)) { out.push(exam); continue; }
      const students = await studentsOf(q, user.school_id, exam.cls, exam.section);
      const subjects = await q("SELECT subject FROM exam_subjects WHERE exam_id=$1 AND school_id=$2", [exam.id, user.school_id]);
      if (students.some((s) => subjects.some((x) => rights.mine(s, x.subject)))) out.push(exam);
    }
    return out;
  };
  api.get("/exams", async (req, res) => {
    const rows = await db.query(`SELECT e.id, e.name, e.cls, e.section, e.date, e.kind, e.published_at,
      (SELECT count(*)::int FROM exam_subjects s WHERE s.exam_id = e.id AND s.paper_date <> '') AS scheduled
      FROM exams e WHERE e.school_id=$1 ORDER BY e.date DESC, e.id DESC`, [req.user.school_id]);
    res.json(await seen(db.query, req.user, rows));
  });
  api.get("/exams/pending", async (req, res) => res.json(await pendingMarks(db.query, req.user)));
  /* A printable report card for every student of a published exam. */
  api.get("/exams/:id/report-cards", async (req, res) => {
    const exam = await findExam(db.query, req);
    if (!exam.published_at) throw bad("Publish the results first, then print the report cards.");
    const id = req.user.school_id;
    const { classTeacher } = await markRights(db.query, req.user);
    const school = await one(db.query, "SELECT name, address, phone, academic_year, grade_scale FROM schools WHERE id=$1", [id]);
    const scale = parseScale(school.grade_scale);
    const students = await db.query("SELECT id, name, cls, section, parent, admission_no, enrolment_no FROM students WHERE school_id=$1 AND cls=$2 AND ($3 = '' OR section=$3) AND active ORDER BY name, id", [id, exam.cls, exam.section]);
    const subjects = await db.query("SELECT subject, max_marks FROM exam_subjects WHERE exam_id=$1 AND school_id=$2 ORDER BY subject", [exam.id, id]);
    const marks = new Map((await db.query("SELECT student_id, subject, score, absent FROM marks WHERE exam_id=$1 AND school_id=$2", [exam.id, id])).map((m) => [`${m.student_id}|${m.subject}`, m]));
    // Indian school years start in April.
    const year = Number(exam.date.slice(0, 4)) - (Number(exam.date.slice(5, 7)) < 4 ? 1 : 0);
    const since = `${year}-04-01`;
    const attended = new Map((await db.query(`SELECT student_id, count(*)::int AS days, count(*) FILTER (WHERE present)::int AS present FROM attendance
      WHERE school_id=$1 AND date >= $2 AND date <= $3 GROUP BY student_id`, [id, since, exam.date])).map((a) => [a.student_id, a]));
    // Report cards are the class teacher's job, not a subject teacher's.
    const mine = students.filter(classTeacher);
    if (students.length && !mine.length) throw new ApiError(403, "Only the class teacher or principal can print report cards.");
    const cards = mine.filter((s) => subjects.some((x) => marks.has(`${s.id}|${x.subject}`))).map((s) => {
      const rows = subjects.map((x) => ({ ...x, score: marks.get(`${s.id}|${x.subject}`)?.score ?? null, absent: Boolean(marks.get(`${s.id}|${x.subject}`)?.absent) }));
      const a = attended.get(s.id);
      return { ...s, ...summarise(rows, scale), attendance: a ? { present: a.present, days: a.days } : null };
    });
    const { grade_scale: _, ...header } = school;
    res.json({ school: header, exam, since, cards });
  });
  /* ---------- date sheet: when each paper is held ---------- */
  const papersOf = (q, school, examId) => q(`SELECT subject, max_marks, paper_date, start_time, end_time FROM exam_subjects
    WHERE exam_id=$1 AND school_id=$2 ORDER BY (paper_date = ''), paper_date, start_time, subject`, [examId, school]);
  /* The same exam made for other classes: same name and date. */
  const groupOf = (q, exam) => q("SELECT id, name, cls, section FROM exams WHERE school_id=$1 AND lower(name)=lower($2) AND date=$3 ORDER BY cls, section, id", [exam.school_id, exam.name, exam.date]);
  const clock = (v, label) => {
    const t = text(v, label, { required: false, max: 5 });
    if (t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw bad(`${label} looks like 09:30.`);
    return t;
  };
  api.get("/exams/:id/schedule", async (req, res) => {
    const exam = await findExam(db.query, req);
    res.json({ exam, group: (await groupOf(db.query, exam)).map(({ id, cls, section }) => ({ id, cls, section })), papers: await papersOf(db.query, req.user.school_id, exam.id) });
  });
  /* papers: [{ subject, date, start, end }]. With all, the same dates go to every class that has this exam. */
  api.put("/exams/:id/schedule", can("academics"), async (req, res) => {
    const list = req.body.papers;
    if (!Array.isArray(list) || !list.length || list.length > 40) throw bad("Give a date for at least one paper.");
    const papers = list.map((p) => {
      const subject = text(p?.subject, "Subject", { max: 60 });
      const day = p.date ? date(p.date, `${subject} date`) : "";
      const start = clock(p.start, `${subject} start time`);
      const end = clock(p.end, `${subject} end time`);
      if (!day && (start || end)) throw bad(`Choose a date for ${subject}.`);
      if (start && end && end <= start) throw bad(`${subject} must end after it starts.`);
      if (end && !start) throw bad(`Give a start time for ${subject}.`);
      return { subject, day, start, end };
    });
    const school = req.user.school_id;
    const classes = await db.tx(async (q) => {
      const exam = await findExam(q, req, "FOR UPDATE");
      let done = 0;
      for (const target of req.body.all ? await groupOf(q, exam) : [exam]) {
        let changed = 0;
        for (const p of papers) {
          changed += (await q(`UPDATE exam_subjects SET paper_date=$1, start_time=$2, end_time=$3 WHERE exam_id=$4 AND school_id=$5 AND lower(subject)=lower($6)
            AND (paper_date <> $1 OR start_time <> $2 OR end_time <> $3) RETURNING subject`, [p.day, p.start, p.end, target.id, school, p.subject])).length;
        }
        // One class cannot sit two papers at once.
        const set = (await papersOf(q, school, target.id)).filter((p) => p.paper_date);
        for (const [i, a] of set.entries()) for (const b of set.slice(i + 1)) {
          if (a.paper_date !== b.paper_date) continue;
          if (!a.start_time || !b.start_time) throw bad(`${a.subject} and ${b.subject} are on the same day. Give both a time.`);
          if (a.start_time < (b.end_time || "24:00") && b.start_time < (a.end_time || "24:00")) throw bad(`Class ${target.cls}${target.section && `-${target.section}`}: ${a.subject} and ${b.subject} are at the same time.`);
        }
        if (!changed) continue;
        done++;
        const students = await studentsOf(q, school, target.cls, target.section);
        await notify(q, school, students.map((s) => s.id), "exam", `${target.name}: the date sheet is out`);
        await audit(q, req.user, "exam.scheduled", "exam", target.id, { papers: set.length });
      }
      return done;
    });
    res.json({ ok: true, classes });
  });
  /* A hall ticket for every student of the class, once the date sheet is made. */
  api.get("/exams/:id/hall-tickets", async (req, res) => {
    const exam = await findExam(db.query, req);
    const school = req.user.school_id;
    const { classTeacher } = await markRights(db.query, req.user);
    const papers = (await papersOf(db.query, school, exam.id)).filter((p) => p.paper_date);
    if (!papers.length) throw bad("Make the date sheet first.");
    const all = await db.query("SELECT id, name, cls, section, parent, admission_no, enrolment_no, photo_id FROM students WHERE school_id=$1 AND cls=$2 AND ($3 = '' OR section=$3) AND active ORDER BY name, id", [school, exam.cls, exam.section]);
    const students = all.filter(classTeacher);
    if (all.length && !students.length) throw new ApiError(403, "Only the class teacher or principal can print hall tickets.");
    const seat = await seatFinder(db.query, school, [exam.id]); // shown once the seating plan is made
    res.json({ school: await one(db.query, "SELECT name, address, phone FROM schools WHERE id=$1", [school]), exam, papers, students: students.map((s) => ({ ...s, seat: seat(exam.id, s.id) })) });
  });

  /* subjects: "Maths:100, English:50". One exam is made for each class chosen; a class that already has it is skipped. */
  api.post("/exams", can("academics"), async (req, res) => {
    const b = req.body;
    const subjects = String(b.subjects || "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => {
      const [name, max = "100"] = s.split(":").map((x) => x.trim());
      return [text(name, "Subject", { max: 60 }), whole(max, "Maximum marks", { min: 1, max: 1000 })];
    });
    if (!subjects.length || subjects.length > 20 || new Set(subjects.map((s) => s[0].toLowerCase())).size !== subjects.length) throw bad("List each subject once, for example Maths:100, English:50.");
    const name = text(b.name, "Exam name", { max: 80 });
    const on = date(b.date, "Exam date");
    const kind = oneOf(b.kind || "", KINDS, "Exam type");
    const classes = targets(b);
    const created = await db.tx(async (q) => {
      // Locks the school row, so pressing twice cannot make the same exam twice.
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [req.user.school_id]);
      let made = 0;
      for (const c of classes) {
        if (await one(q, "SELECT 1 FROM exams WHERE school_id=$1 AND lower(name)=lower($2) AND cls=$3 AND section=$4 AND date=$5", [req.user.school_id, name, c.cls, c.section, on])) continue;
        const { id } = await one(q, "INSERT INTO exams (school_id, name, cls, section, date, kind) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [req.user.school_id, name, c.cls, c.section, on, kind]);
        for (const [subject, max] of subjects) await q("INSERT INTO exam_subjects (school_id, exam_id, subject, max_marks) VALUES ($1,$2,$3,$4)", [req.user.school_id, id, subject, max]);
        await audit(q, req.user, "exam.created", "exam", id, { name, cls: c.cls, section: c.section });
        made++;
      }
      if (!made) throw new ApiError(409, "This exam already exists for those classes.");
      return made;
    });
    res.json({ ok: true, created, skipped: classes.length - created });
  });
  api.get("/exams/:id", async (req, res) => {
    const exam = await findExam(db.query, req);
    const rights = await markRights(db.query, req.user);
    const all = await studentsOf(db.query, req.user.school_id, exam.cls, exam.section);
    const every = await db.query("SELECT subject, max_marks FROM exam_subjects WHERE exam_id=$1 AND school_id=$2 ORDER BY subject", [exam.id, req.user.school_id]);
    // A subject teacher is sent only their own subjects and children.
    const subjects = every.filter((x) => !all.length || all.some((s) => rights.mine(s, x.subject)));
    const students = all.filter((s) => subjects.some((x) => rights.mine(s, x.subject)));
    const marks = (await db.query("SELECT student_id, subject, score, absent FROM marks WHERE exam_id=$1 AND school_id=$2", [exam.id, req.user.school_id]))
      .filter((m) => { const s = all.find((x) => x.id === m.student_id); return req.user.role !== "teacher" || (s && rights.mine(s, m.subject)); });
    res.json({
      exam, subjects, marks,
      // Totals and grades are shown only to someone who sees every subject of every child.
      full: subjects.length === every.length && students.length === all.length && students.every((s) => every.every((x) => rights.mine(s, x.subject))),
      scale: parseScale((await one(db.query, "SELECT grade_scale FROM schools WHERE id=$1", [req.user.school_id])).grade_scale),
      students: students.map((s) => ({ id: s.id, name: s.name, subjects: subjects.filter((x) => rights.mine(s, x.subject)).map((x) => x.subject) })),
    });
  });
  /* marks: [{ student_id, subject, score }] where score is a number, "AB" for absent, or "" to clear. */
  api.put("/exams/:id/marks", async (req, res) => {
    const list = req.body.marks;
    if (!Array.isArray(list) || !list.length || list.length > 5000) throw bad("Enter some marks first.");
    const reason = text(req.body.reason, "Reason", { required: false, max: 200 });
    const changed = await db.tx(async (q) => {
      const exam = await findExam(q, req, "FOR UPDATE");
      // Office staff only read. Which marks a teacher may type is checked mark by mark below.
      if (req.user.role !== "teacher" && !allowed(req.user.role).academics) throw new ApiError(403, "Only a teacher or the principal can do this.");
      const rights = await markRights(q, req.user);
      if (exam.published_at) {
        if (!allowed(req.user.role).academics) throw new ApiError(403, "Results are published. Ask the principal to change them.");
        if (!reason) throw new ApiError(409, "Results are published. Give a reason for the change.");
      }
      const max = new Map((await q("SELECT subject, max_marks FROM exam_subjects WHERE exam_id=$1 AND school_id=$2", [exam.id, req.user.school_id])).map((s) => [s.subject, s.max_marks]));
      const roll = new Map((await studentsOf(q, req.user.school_id, exam.cls, exam.section)).map((s) => [s.id, s]));
      const students = new Map([...roll.values()].map((s) => [s.id, s.name]));
      const before = new Map((await q("SELECT student_id, subject, score, absent FROM marks WHERE exam_id=$1 AND school_id=$2", [exam.id, req.user.school_id]))
        .map((m) => [`${m.student_id}|${m.subject}`, m.absent ? "AB" : String(m.score)]));
      const changes = [];
      for (const m of list) {
        if (!students.has(m.student_id) || !max.has(m.subject)) throw bad("A student or subject does not belong to this exam.");
        if (!rights.mine(roll.get(m.student_id), m.subject)) throw new ApiError(403, "You can enter marks only for your own subjects.");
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
