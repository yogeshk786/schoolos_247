/* How one student is doing: every exam with their marks, the class average and their place in it, and the online tests they took.
   The percentage is worked out as on the report card: a paper missed counts as zero. A paper whose mark has not been entered yet is left out. */
import { ApiError, whole } from "./util.js";
import { parseScale } from "./academics.js";

const one = async (q, sql, params) => (await q(sql, params))[0];
export const pct = (part, all) => (all ? Math.round((part / all) * 1000) / 10 : 0);
/* The last number of the school's result rule is the pass mark in percent. */
export const passMark = async (q, schoolId) => Number(String((await one(q, "SELECT result_rule FROM schools WHERE id=$1", [schoolId]))?.result_rule || "").split(",")[3]) || 33;

/* Each student's percentage in one exam. marks: [{ student_id, subject, score, absent }]; full: subject to maximum marks. */
export function percentages(marks, full) {
  const by = new Map();
  for (const m of marks) {
    if (!full.has(m.subject) || (m.score === null && !m.absent)) continue;
    const s = by.get(m.student_id) || { got: 0, out: 0 };
    s.got += m.absent ? 0 : m.score;
    s.out += full.get(m.subject);
    by.set(m.student_id, s);
  }
  return new Map([...by].map(([id, s]) => [id, pct(s.got, s.out)]));
}
const mean = (list) => (list.length ? Math.round((list.reduce((t, n) => t + n, 0) / list.length) * 10) / 10 : 0);

export async function performanceOf(q, schoolId, studentId) {
  const exams = await q(`SELECT e.id, e.name, e.kind, e.cls, e.section, e.date, e.published_at FROM exams e
    WHERE e.school_id=$1 AND EXISTS (SELECT 1 FROM marks m WHERE m.exam_id = e.id AND m.student_id = $2 AND (m.score IS NOT NULL OR m.absent)) ORDER BY e.date, e.id`, [schoolId, studentId]);
  const ids = exams.map((e) => e.id);
  const papers = ids.length ? await q("SELECT exam_id, subject, max_marks FROM exam_subjects WHERE exam_id = ANY($1::int[]) ORDER BY subject", [ids]) : [];
  const marks = ids.length ? await q("SELECT exam_id, student_id, subject, score, absent FROM marks WHERE exam_id = ANY($1::int[])", [ids]) : [];
  const scale = parseScale((await one(q, "SELECT grade_scale FROM schools WHERE id=$1", [schoolId])).grade_scale);

  const list = exams.map((e) => {
    const mine = papers.filter((p) => p.exam_id === e.id);
    const full = new Map(mine.map((p) => [p.subject, p.max_marks]));
    const all = marks.filter((m) => m.exam_id === e.id);
    const everyone = percentages(all, full);
    const percent = everyone.get(studentId) ?? 0;
    return {
      id: e.id, name: e.name, kind: e.kind, cls: e.cls, section: e.section, date: e.date, published: Boolean(e.published_at), percent,
      grade: scale.find((b) => percent >= b.min).name,
      place: 1 + [...everyone.values()].filter((p) => p > percent).length, of: everyone.size, classAverage: mean([...everyone.values()]),
      subjects: mine.map((p) => {
        const row = all.find((m) => m.student_id === studentId && m.subject === p.subject);
        const sat = all.filter((m) => m.subject === p.subject && m.score !== null && !m.absent).map((m) => pct(m.score, p.max_marks));
        const entered = Boolean(row && (row.score !== null || row.absent));
        return { subject: p.subject, max: p.max_marks, score: row?.score ?? null, absent: Boolean(row?.absent), entered, percent: entered ? pct(row.absent ? 0 : row.score, p.max_marks) : null, classAverage: mean(sat) };
      }),
    };
  });

  // Each subject over all the exams, the weakest last, so it is plain where help is needed.
  const names = [...new Set(list.flatMap((e) => e.subjects.filter((s) => s.entered).map((s) => s.subject)))];
  const subjects = names.map((subject) => {
    const rows = list.flatMap((e) => e.subjects.filter((s) => s.subject === subject && s.entered));
    return { subject, exams: rows.length, percent: mean(rows.map((r) => r.percent)), classAverage: mean(rows.map((r) => r.classAverage)) };
  }).sort((a, b) => b.percent - a.percent || a.subject.localeCompare(b.subject));

  const tests = await q(`SELECT z.title, z.subject, a.score, a.submitted_at, (SELECT COALESCE(sum(marks), 0)::int FROM quiz_questions qq WHERE qq.quiz_id = z.id) AS total
    FROM quiz_attempts a JOIN quizzes z ON z.id = a.quiz_id WHERE a.student_id=$1 AND a.school_id=$2 AND a.submitted_at IS NOT NULL ORDER BY a.submitted_at DESC LIMIT 30`, [studentId, schoolId]);
  return {
    pass: await passMark(q, schoolId), exams: list, subjects, average: mean(list.map((e) => e.percent)),
    tests: tests.map((t) => ({ title: t.title, subject: t.subject, score: t.score, total: t.total, percent: pct(t.score, t.total), at: t.submitted_at })),
  };
}

export function performanceRoutes(api, { db }) {
  api.get("/students/:id/performance", async (req, res) => {
    const id = whole(req.params.id, "Student", { min: 1 });
    if (!(await one(db.query, "SELECT 1 FROM students WHERE id=$1 AND school_id=$2", [id, req.user.school_id]))) throw new ApiError(404, "Student not found.");
    res.json(await performanceOf(db.query, req.user.school_id, id));
  });
}
