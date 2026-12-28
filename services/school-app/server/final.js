/*
 * The year's final result: each subject is the weighted mix of unit tests, half-yearly and annual.
 * Only published exams count. A child passes with at least the pass mark in every subject.
 */
import { ApiError, bad, text, whole, oneOf, today } from "./util.js";
import { can, teaches, audit } from "./access.js";
import { parseScale } from "./academics.js";

export const KINDS = ["", "unit", "half", "annual", "other"];
const PARTS = [["unit", "Unit tests"], ["half", "Half-yearly"], ["annual", "Annual"]];

/* "20,30,50,33": weights of unit tests, half-yearly and annual, then the pass mark. */
export function readRule(value) {
  const [unit, half, annual, pass] = String(value).split(",").map(Number);
  return { unit, half, annual, pass };
}

/* Indian school years run from April to March. */
export const yearOf = (day) => Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 4 ? 1 : 0);

const round = (n) => Math.round(n * 10) / 10;

/*
 * marks: [{ subject, kind, score, max }] for one child; score is 0 when absent.
 * A subject with a part missing gets no final mark, so nobody is passed or failed on half a year.
 */
export function finalFor(marks, subjects, rule, scale) {
  const rows = subjects.map((subject) => {
    const parts = {};
    for (const [kind] of PARTS) {
      const list = marks.filter((m) => m.subject === subject && m.kind === kind);
      parts[kind] = list.length ? round(list.reduce((t, m) => t + (m.score / m.max) * 100, 0) / list.length) : null;
    }
    const missing = PARTS.filter(([kind]) => rule[kind] > 0 && parts[kind] === null).map(([, name]) => name);
    const final = missing.length ? null : round(PARTS.reduce((t, [kind]) => t + (rule[kind] ? parts[kind] * rule[kind] : 0), 0) / 100);
    return { subject, ...parts, missing, final, passed: final === null ? null : final >= rule.pass };
  });
  const complete = rows.length > 0 && rows.every((r) => r.final !== null);
  const percent = complete ? round(rows.reduce((t, r) => t + r.final, 0) / rows.length) : null;
  const failed = rows.filter((r) => r.passed === false).map((r) => r.subject);
  return { rows, percent, failed, result: !complete ? "Incomplete" : failed.length ? "Not passed" : "Passed",
    grade: complete ? scale.find((b) => percent >= b.min).name : null };
}

export function finalRoutes(api, { db }) {
  api.get("/final", async (req, res) => {
    const school = req.user.school_id;
    const cls = text(req.query.cls, "Class", { max: 12 });
    const section = text(req.query.section, "Section", { required: false, max: 8 }).toUpperCase();
    const year = req.query.year ? whole(req.query.year, "Year", { min: 2000, max: 2100 }) : yearOf(today());
    const info = (await db.query("SELECT name, address, phone, grade_scale, result_rule FROM schools WHERE id=$1", [school]))[0];
    const all = await db.query("SELECT id, name, cls, section, parent, admission_no, enrolment_no FROM students WHERE school_id=$1 AND cls=$2 AND section=$3 AND active ORDER BY name, id", [school, cls, section]);
    const students = req.user.role === "teacher" ? all.filter(await teaches(db.query, req.user)) : all;
    if (all.length && !students.length) throw new ApiError(403, "Only the class teacher or principal can see this.");

    // Exams held for the whole class count for each of its sections.
    const exams = (await db.query("SELECT id, name, kind, date, published_at FROM exams WHERE school_id=$1 AND cls=$2 AND (section='' OR section=$3) AND date >= $4 AND date <= $5 ORDER BY date, id",
      [school, cls, section, `${year}-04-01`, `${year + 1}-03-31`]));
    const counted = exams.filter((e) => e.published_at && PARTS.some(([kind]) => kind === e.kind));
    const marks = counted.length ? await db.query(`SELECT m.student_id, m.exam_id, m.subject, m.score, m.absent, s.max_marks FROM marks m
      JOIN exam_subjects s ON s.exam_id = m.exam_id AND s.subject = m.subject WHERE m.school_id=$1 AND m.exam_id = ANY($2::int[])`, [school, counted.map((e) => e.id)]) : [];
    const kindOf = new Map(counted.map((e) => [e.id, e.kind]));
    const subjects = counted.length
      ? (await db.query("SELECT DISTINCT subject FROM exam_subjects WHERE school_id=$1 AND exam_id = ANY($2::int[]) ORDER BY subject", [school, counted.map((e) => e.id)])).map((r) => r.subject)
      : [];
    const rule = readRule(info.result_rule);
    const scale = parseScale(info.grade_scale);
    res.json({
      school: { name: info.name, address: info.address, phone: info.phone }, cls, section, year, rule,
      // Said on screen, so a forgotten exam is noticed before results are printed.
      ignored: exams.filter((e) => !counted.includes(e)).map((e) => ({ name: e.name, why: !e.published_at ? "not published" : e.kind === "other" ? "marked as not counted" : "no exam type chosen" })),
      used: counted.map((e) => ({ name: e.name, kind: e.kind })),
      students: students.map((s) => ({ ...s, ...finalFor(marks.filter((m) => m.student_id === s.id).map((m) => ({ subject: m.subject, kind: kindOf.get(m.exam_id), score: m.absent ? 0 : m.score, max: m.max_marks })), subjects, rule, scale) })),
    });
  });

  api.put("/result-rule", can("academics"), async (req, res) => {
    const b = req.body;
    const weights = ["unit", "half", "annual"].map((k) => whole(b[k], "Weight", { max: 100 }));
    const pass = whole(b.pass, "Pass mark", { min: 1, max: 100 });
    if (weights.reduce((a, c) => a + c, 0) !== 100) throw bad("The three weights must add up to 100.");
    await db.query("UPDATE schools SET result_rule=$1 WHERE id=$2", [[...weights, pass].join(","), req.user.school_id]);
    await audit(db.query, req.user, "result.rule_changed", "school", req.user.school_id, { weights, pass });
    res.json({ ok: true });
  });

  /* Which part of the year's result an exam belongs to. */
  api.put("/exams/:id/kind", can("academics"), async (req, res) => {
    const kind = oneOf(req.body.kind, KINDS, "Exam type");
    const rows = await db.query("UPDATE exams SET kind=$1 WHERE id=$2 AND school_id=$3 RETURNING id", [kind, whole(req.params.id, "Exam", { min: 1 }), req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "Exam not found.");
    await audit(db.query, req.user, "exam.type_changed", "exam", rows[0].id, { kind });
    res.json({ ok: true });
  });
}
