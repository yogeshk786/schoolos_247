/* Analytics: the school's figures over time, and how each exam went. Everything here is read from the records; nothing is stored. */
import { ApiError, whole, today } from "./util.js";
import { can } from "./access.js";
import { moneyByMonth } from "./expenses.js";
import { STAGES } from "./admissions.js";

const one = async (q, sql, params) => (await q(sql, params))[0];
const REPORT_MODEL = "claude-opus-5-6";
const pct = (part, whole_) => (whole_ ? Math.round((part / whole_) * 1000) / 10 : 0);
const before = (m, n) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 - n, 1)).toISOString().slice(0, 7);
const classOf = (r) => r.cls + (r.section ? `-${r.section}` : "");
/* The last number of the school's result rule is the pass mark in percent. */
const passMark = async (q, schoolId) => Number(String((await one(q, "SELECT result_rule FROM schools WHERE id=$1", [schoolId]))?.result_rule || "").split(",")[3]) || 33;

/* How one exam went: every student's percentage, each subject's average, who did best and who needs help.
   A student's percentage is their marks over the full marks of the papers they sat; a paper they missed is left out. */
export async function examStats(q, schoolId, examId, pass) {
  const subjects = await q("SELECT subject, max_marks FROM exam_subjects WHERE exam_id=$1 AND school_id=$2 ORDER BY subject", [examId, schoolId]);
  const full = new Map(subjects.map((s) => [s.subject, s.max_marks]));
  const marks = await q(`SELECT m.student_id, s.name, m.subject, m.score FROM marks m JOIN students s ON s.id = m.student_id
    WHERE m.exam_id=$1 AND m.school_id=$2 AND m.score IS NOT NULL AND NOT m.absent`, [examId, schoolId]);
  const byStudent = new Map();
  for (const m of marks) {
    if (!full.has(m.subject)) continue;
    const s = byStudent.get(m.student_id) || { id: m.student_id, name: m.name, got: 0, out: 0 };
    s.got += m.score; s.out += full.get(m.subject);
    byStudent.set(m.student_id, s);
  }
  const students = [...byStudent.values()].map((s) => ({ id: s.id, name: s.name, percent: pct(s.got, s.out) })).sort((a, b) => b.percent - a.percent || a.name.localeCompare(b.name));
  const scores = students.map((s) => s.percent);
  const bands = [["90% and above", 90, 101], ["75% to 89%", 75, 90], ["60% to 74%", 60, 75], [`${pass}% to 59%`, pass, 60], [`Below ${pass}%`, -1, pass]]
    .filter(([, from, to]) => to > from).map(([label, from, to]) => ({ label, students: scores.filter((p) => p >= from && p < to).length }));
  return {
    students: students.length, pass,
    average: scores.length ? Math.round((scores.reduce((t, p) => t + p, 0) / scores.length) * 10) / 10 : 0,
    highest: scores.length ? scores[0] : 0, lowest: scores.length ? scores.at(-1) : 0,
    passed: pct(scores.filter((p) => p >= pass).length, scores.length),
    subjects: subjects.map((sub) => {
      const list = marks.filter((m) => m.subject === sub.subject).map((m) => m.score);
      return { subject: sub.subject, max: sub.max_marks, sat: list.length, average: list.length ? pct(list.reduce((t, n) => t + n, 0), list.length * sub.max_marks) : 0,
        highest: list.length ? Math.max(...list) : 0, lowest: list.length ? Math.min(...list) : 0 };
    }),
    top: students.slice(0, 5), help: students.filter((s) => s.percent < pass).slice(-10).reverse(), bands,
  };
}

export function analyticsRoutes(api, { db, accounts, assistant }) {
  /* One exam: averages, bands, the best five and those below the pass mark. A teacher sees it for a class they teach. */
  api.get("/exams/:id/analysis", async (req, res) => {
    const school = req.user.school_id;
    const exam = await one(db.query, "SELECT id, name, cls, section, date, published_at FROM exams WHERE id=$1 AND school_id=$2", [whole(req.params.id, "Exam", { min: 1 }), school]);
    if (!exam) throw new ApiError(404, "That exam was not found.");
    if (req.user.role === "teacher" && !(await one(db.query, "SELECT 1 FROM teacher_classes WHERE user_id=$1 AND school_id=$2 AND cls=$3 AND (section='' OR section=$4)", [req.user.id, school, exam.cls, exam.section]))) {
      throw new ApiError(403, "This is not one of your classes.");
    }
    res.json({ exam, ...(await examStats(db.query, school, exam.id, await passMark(db.query, school))) });
  });

  /* The whole school over time. The owner also sees money; the principal sees everything else. */
  async function figures(req) {
    const school = req.user.school_id;
    const day = today();
    const month = day.slice(0, 7);
    const students = (await accounts(school)).filter((s) => s.active);
    const pass = await passMark(db.query, school);

    const days = (await db.query(`SELECT date, count(*) FILTER (WHERE status IS DISTINCT FROM 'excused')::int AS marked, count(*) FILTER (WHERE present AND status IS DISTINCT FROM 'excused')::int AS present FROM attendance
      WHERE school_id=$1 AND date <= $2 GROUP BY date ORDER BY date DESC LIMIT 30`, [school, day])).reverse()
      .map((d) => ({ date: d.date, marked: d.marked, present: d.present, percent: pct(d.present, d.marked) }));
    const monthDays = days.filter((d) => d.date.startsWith(month));

    const byClass = await db.query(`SELECT s.cls, s.section, count(*) FILTER (WHERE a.status IS DISTINCT FROM 'excused')::int AS marked, count(*) FILTER (WHERE a.present AND a.status IS DISTINCT FROM 'excused')::int AS present FROM attendance a JOIN students s ON s.id = a.student_id
      WHERE a.school_id=$1 AND a.date LIKE $2 AND s.active GROUP BY s.cls, s.section`, [school, `${month}-%`]);
    const exams = await db.query(`SELECT e.id, e.name, e.cls, e.section, e.date FROM exams e WHERE e.school_id=$1 AND EXISTS (SELECT 1 FROM marks m WHERE m.exam_id = e.id AND m.score IS NOT NULL)
      ORDER BY e.date DESC, e.id DESC LIMIT 12`, [school]);
    const results = [];
    for (const e of exams) {
      const s = await examStats(db.query, school, e.id, pass);
      results.push({ id: e.id, name: e.name, cls: classOf(e), of: e.cls, section: e.section, date: e.date, students: s.students, average: s.average, passed: s.passed });
    }
    const classes = [...new Set(students.map(classOf))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((name) => {
      const group = students.filter((s) => classOf(s) === name);
      const a = byClass.find((r) => classOf(r) === name);
      return { cls: name, students: group.length, attendance: a ? pct(a.present, a.marked) : null, pending: group.reduce((t, s) => t + Math.max(0, s.balance), 0), overdue: group.reduce((t, s) => t + Math.max(0, s.overdue), 0),
        // An exam set for the whole class counts for each of its sections.
        exam: results.find((r) => r.of === group[0].cls && (!r.section || r.section === group[0].section)) || null };
    });

    const stages = await db.query("SELECT status, count(*)::int AS n FROM leads WHERE school_id=$1 AND created >= $2 GROUP BY status", [school, `${before(month, 11)}-01`]);
    const enquiries = [];
    for (let n = 5; n >= 0; n--) {
      const m = before(month, n);
      const r = await one(db.query, "SELECT count(*)::int AS asked, count(*) FILTER (WHERE status='admitted')::int AS admitted FROM leads WHERE school_id=$1 AND created LIKE $2", [school, `${m}-%`]);
      enquiries.push({ month: m, asked: r.asked, admitted: r.admitted });
    }
    const collected = (await one(db.query, "SELECT COALESCE(sum(amount), 0)::int AS total FROM payments WHERE school_id=$1 AND date LIKE $2 AND cancelled_reason IS NULL", [school, `${month}-%`])).total;

    return {
      month, pass,
      totals: { students: students.length, attendance: pct(monthDays.reduce((t, d) => t + d.present, 0), monthDays.reduce((t, d) => t + d.marked, 0)), daysMarked: monthDays.length,
        collected, pending: students.reduce((t, s) => t + Math.max(0, s.balance), 0), overdue: students.reduce((t, s) => t + Math.max(0, s.overdue), 0) },
      attendance: days, minimum: (await one(db.query, "SELECT attendance_minimum FROM schools WHERE id=$1", [school])).attendance_minimum,
      money: can.is(req.user, "fees") ? await moneyByMonth(db.query, school) : null,
      admissions: { stages: STAGES.map((stage) => ({ stage, count: stages.find((s) => s.status === stage)?.n || 0 })), months: enquiries },
      classes, exams: results,
    };
  }
  api.get("/analytics", can("audit"), async (req, res) => res.json(await figures(req)));

  /* The same figures, put into a few plain sentences by the assistant: what went well, what needs attention, what to do next.
     Nothing is stored. The assistant is given numbers only, never a student's or a parent's name. */
  api.post("/analytics/report", can("audit"), async (req, res) => {
    if (!assistant) throw new ApiError(503, "The written report needs the AI key. It is the same key that the Ask box uses.");
    const d = await figures(req);
    const facts = {
      month: d.month, students: d.totals.students, attendance_percent_this_month: d.totals.attendance, school_days_marked: d.totals.daysMarked, minimum_attendance_percent: d.minimum,
      fees_received_this_month: d.totals.collected, fees_pending: d.totals.pending, fees_overdue: d.totals.overdue,
      money_by_month: d.money, enquiries_by_stage: d.admissions.stages, enquiries_by_month: d.admissions.months,
      classes: d.classes.map((c) => ({ class: c.cls, students: c.students, attendance_percent: c.attendance, fees_pending: c.pending, fees_overdue: c.overdue, latest_exam_average: c.exam?.average ?? null })),
      exams: d.exams.map((e) => ({ exam: e.name, class: e.cls, average_percent: e.average, passed_percent: e.passed })), pass_mark_percent: d.pass,
    };
    const reply = await assistant.create({
      model: REPORT_MODEL, max_tokens: 4000, output_config: { effort: "low" },
      system: "You write a short monthly report for the owner of a school in India. Write in plain English that someone who is not technical can read easily. Use only the figures you are given; if a figure is missing or zero because nothing was recorded, say that it was not recorded rather than guessing. Amounts are in rupees: write them as ₹1,62,000. No headings, no bold, no bullet symbols. Three short paragraphs: what is going well, what needs attention (name the classes concerned), and three things to do this week, numbered 1 to 3. At most 180 words.",
      messages: [{ role: "user", content: `Here are this month's figures for the school, as JSON.\n\n${JSON.stringify(facts)}` }],
    });
    if (reply.stop_reason === "refusal") throw new ApiError(502, "The assistant could not write this report. Please try again.");
    const written = (reply.content || []).filter((c) => c.type === "text").map((c) => c.text).join("").trim();
    if (!written) throw new ApiError(502, "The assistant gave no answer. Please try again.");
    res.json({ month: d.month, text: written });
  });
}
