/* The syllabus: what each class is to be taught in each subject, in order, with a lesson plan for each topic.
   A topic is ticked off section by section as it is taught, so the school sees how far every class has got. */
import { ApiError, bad, text, whole, today } from "./util.js";
import { audit } from "./access.js";

const one = async (q, sql, params) => (await q(sql, params))[0];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const month = (value) => {
  const m = text(value, "Month", { required: false, max: 7 });
  if (m && !MONTH.test(m)) throw bad("The month looks like 2027-01.");
  return m;
};

/* The owner and principal may change any class. A teacher may change the classes they teach, and tick off their own sections. */
async function allowed(db, user, cls, section) {
  if (["owner", "principal"].includes(user.role)) return true;
  if (user.role !== "teacher") return false;
  const rows = await db.query("SELECT section FROM teacher_classes WHERE user_id=$1 AND school_id=$2 AND cls=$3", [user.id, user.school_id, cls]);
  return section === undefined ? rows.length > 0 : rows.some((r) => !r.section || r.section === section);
}
const sectionsOf = async (q, schoolId, cls) => [...new Set((await q(`SELECT section FROM classes WHERE school_id=$1 AND cls=$2
  UNION SELECT section FROM students WHERE school_id=$1 AND cls=$2 AND active`, [schoolId, cls])).map((r) => r.section))].sort();

/* For the parent app: how far the child's section has got in each subject, what was taught last and what comes next. */
export async function coverage(q, schoolId, cls, section) {
  const rows = await q(`SELECT t.subject, t.title, t.seq, d.done_on FROM topics t LEFT JOIN topic_done d ON d.topic_id = t.id AND d.section = $3
    WHERE t.school_id=$1 AND t.cls=$2 ORDER BY t.subject, t.seq, t.id`, [schoolId, cls, section || ""]);
  const bySubject = new Map();
  for (const r of rows) bySubject.set(r.subject, [...(bySubject.get(r.subject) || []), r]);
  return [...bySubject].map(([subject, list]) => {
    const done = list.filter((t) => t.done_on);
    return { subject, total: list.length, done: done.length, last: done.sort((a, b) => (a.done_on < b.done_on ? 1 : -1))[0]?.title || "", next: list.find((t) => !t.done_on)?.title || "" };
  });
}

export function syllabusRoutes(api, { db }) {
  /* The classes this person may open, and the subjects to choose from. */
  api.get("/syllabus/classes", async (req, res) => {
    const school = req.user.school_id;
    const all = [...new Set((await db.query("SELECT cls FROM classes WHERE school_id=$1 UNION SELECT cls FROM students WHERE school_id=$1 AND active", [school])).map((r) => r.cls))];
    const mine = req.user.role === "teacher" ? new Set((await db.query("SELECT cls FROM teacher_classes WHERE user_id=$1 AND school_id=$2", [req.user.id, school])).map((r) => r.cls)) : null;
    const subjects = await db.query("SELECT name FROM subjects WHERE school_id=$1 UNION SELECT subject FROM topics WHERE school_id=$1", [school]);
    res.json({
      classes: all.filter((c) => !mine || mine.has(c)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      subjects: [...new Set(subjects.map((s) => s.name))].sort(),
    });
  });
  /* One class and subject: the topics in order, and which sections have finished each. */
  api.get("/syllabus", async (req, res) => {
    const school = req.user.school_id;
    const cls = text(req.query.cls, "Class", { max: 12 });
    const subject = text(req.query.subject, "Subject", { max: 60 });
    if (req.user.role === "teacher" && !(await allowed(db, req.user, cls))) throw new ApiError(403, "This is not one of your classes.");
    const topics = await db.query("SELECT id, seq, title, plan, planned_for FROM topics WHERE school_id=$1 AND cls=$2 AND lower(subject)=lower($3) ORDER BY seq, id", [school, cls, subject]);
    const done = await db.query("SELECT d.topic_id, d.section, d.done_on FROM topic_done d JOIN topics t ON t.id = d.topic_id WHERE t.school_id=$1 AND t.cls=$2 AND lower(t.subject)=lower($3)", [school, cls, subject]);
    const sections = await sectionsOf(db.query, school, cls);
    const mine = [];
    for (const s of sections) if (await allowed(db, req.user, cls, s)) mine.push(s);
    res.json({
      sections, edit: await allowed(db, req.user, cls), tick: mine,
      topics: topics.map((t) => ({ ...t, done: Object.fromEntries(done.filter((d) => d.topic_id === t.id).map((d) => [d.section, d.done_on])) })),
    });
  });

  /* Every class and subject on one page: how many topics, how many taught, and how many are behind the plan. */
  api.get("/syllabus/overview", async (req, res) => {
    const school = req.user.school_id;
    const now = today().slice(0, 7);
    const topics = await db.query("SELECT id, cls, subject, planned_for FROM topics WHERE school_id=$1", [school]);
    const done = new Set((await db.query("SELECT topic_id, section FROM topic_done WHERE school_id=$1", [school])).map((d) => `${d.topic_id}|${d.section}`));
    const teaching = req.user.role === "teacher" ? await db.query("SELECT cls, section FROM teacher_classes WHERE user_id=$1 AND school_id=$2", [req.user.id, school]) : null;
    const rows = [];
    for (const cls of [...new Set(topics.map((t) => t.cls))]) {
      for (const section of await sectionsOf(db.query, school, cls)) {
        if (teaching && !teaching.some((r) => r.cls === cls && (!r.section || r.section === section))) continue;
        for (const subject of [...new Set(topics.filter((t) => t.cls === cls).map((t) => t.subject))]) {
          const list = topics.filter((t) => t.cls === cls && t.subject === subject);
          const taught = list.filter((t) => done.has(`${t.id}|${section}`));
          rows.push({ cls, section, subject, total: list.length, done: taught.length, late: list.filter((t) => t.planned_for && t.planned_for < now && !done.has(`${t.id}|${section}`)).length });
        }
      }
    }
    res.json(rows.sort((a, b) => a.cls.localeCompare(b.cls, undefined, { numeric: true }) || a.section.localeCompare(b.section) || a.subject.localeCompare(b.subject)));
  });

  /* Adds topics to the end of a subject, one per line. */
  api.post("/syllabus/topics", async (req, res) => {
    const school = req.user.school_id;
    const cls = text(req.body.cls, "Class", { max: 12 });
    const subject = text(req.body.subject, "Subject", { max: 60 });
    if (!(await allowed(db, req.user, cls))) throw new ApiError(403, "Only the owner, the principal or a teacher of this class can change its syllabus.");
    const titles = String(req.body.titles || "").split(/\r?\n/).map((t) => t.trim()).filter(Boolean);
    if (!titles.length) throw bad("Write at least one topic.");
    if (titles.length > 60) throw bad("Add at most 60 topics at a time.");
    const planned = month(req.body.planned_for);
    const added = await db.tx(async (q) => {
      let seq = (await one(q, "SELECT COALESCE(max(seq), 0)::int AS n FROM topics WHERE school_id=$1 AND cls=$2 AND lower(subject)=lower($3)", [school, cls, subject])).n;
      for (const t of titles) await q("INSERT INTO topics (school_id, cls, subject, seq, title, planned_for) VALUES ($1,$2,$3,$4,$5,$6)", [school, cls, subject, ++seq, text(t, "Topic", { max: 160 }), planned]);
      await audit(q, req.user, "syllabus.topics_added", "class", null, { cls, subject, topics: titles.length });
      return titles.length;
    });
    res.json({ ok: true, added });
  });

  const topic = async (req) => {
    const id = whole(req.params.id, "Topic", { min: 1 });
    const found = await one(db.query, "SELECT id, cls, subject, title FROM topics WHERE id=$1 AND school_id=$2", [id, req.user.school_id]);
    if (!found) throw new ApiError(404, "That topic was not found.");
    return found;
  };
  /* The topic's name, its lesson plan and the month it is planned for. */
  api.put("/syllabus/topics/:id", async (req, res) => {
    const t = await topic(req);
    if (!(await allowed(db, req.user, t.cls))) throw new ApiError(403, "This is not one of your classes.");
    await db.query("UPDATE topics SET title=$1, plan=$2, planned_for=$3 WHERE id=$4", [text(req.body.title, "Topic", { max: 160 }), text(req.body.plan, "Lesson plan", { required: false, max: 2000 }), month(req.body.planned_for), t.id]);
    await audit(db.query, req.user, "syllabus.topic_changed", "topic", t.id, { cls: t.cls, subject: t.subject });
    res.json({ ok: true });
  });
  api.post("/syllabus/topics/:id/delete", async (req, res) => {
    const t = await topic(req);
    if (!(await allowed(db, req.user, t.cls))) throw new ApiError(403, "This is not one of your classes.");
    await db.query("DELETE FROM topics WHERE id=$1", [t.id]);
    await audit(db.query, req.user, "syllabus.topic_removed", "topic", t.id, { cls: t.cls, subject: t.subject, title: t.title });
    res.json({ ok: true });
  });
  /* Ticks a topic as taught for one section, or takes the tick off. */
  api.post("/syllabus/topics/:id/done", async (req, res) => {
    const t = await topic(req);
    const section = text(req.body.section, "Section", { required: false, max: 12 });
    if (!(await allowed(db, req.user, t.cls, section))) throw new ApiError(403, "This is not one of your classes.");
    if (req.body.done === false) await db.query("DELETE FROM topic_done WHERE topic_id=$1 AND section=$2", [t.id, section]);
    else await db.query("INSERT INTO topic_done (topic_id, section, school_id, done_on, user_id) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (topic_id, section) DO NOTHING", [t.id, section, req.user.school_id, today(), req.user.id]);
    res.json({ ok: true });
  });
}
