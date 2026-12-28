/* Online tests: multiple-choice questions set by a teacher, taken once by each student from the parent app, and marked by themselves.
   The correct answers never leave the server until the student has handed the test in. */
import { ApiError, bad, text, whole, date, today } from "./util.js";
import { audit } from "./access.js";

const one = async (q, sql, params) => (await q(sql, params))[0];
const GRACE = 60; // seconds allowed after the time is up, for a slow connection
const classOf = (r) => r.cls + (r.section ? `-${r.section}` : "");
const pct = (part, all) => (all ? Math.round((part / all) * 1000) / 10 : 0);

/* The owner and principal set tests for any class. A teacher sets them for a class they teach. */
async function allowed(db, user, cls, section) {
  if (["owner", "principal"].includes(user.role)) return true;
  if (user.role !== "teacher") return false;
  const rows = await db.query("SELECT section FROM teacher_classes WHERE user_id=$1 AND school_id=$2 AND cls=$3", [user.id, user.school_id, cls]);
  return rows.some((r) => !r.section || !section || r.section === section);
}
function questionsFrom(list) {
  if (!Array.isArray(list) || !list.length) throw bad("Add at least one question.");
  if (list.length > 50) throw bad("A test can have at most 50 questions.");
  return list.map((q, i) => {
    const options = (Array.isArray(q.options) ? q.options : []).map((o) => String(o ?? "").trim()).filter(Boolean);
    if (options.length < 2 || options.length > 6) throw bad(`Question ${i + 1} needs between 2 and 6 answers to choose from.`);
    const answer = whole(q.answer, `The correct answer of question ${i + 1}`, { max: 5 });
    if (answer >= options.length) throw bad(`Mark the correct answer of question ${i + 1}.`);
    return { question: text(q.question, `Question ${i + 1}`, { max: 500 }), options: options.map((o) => o.slice(0, 200)), answer, marks: whole(q.marks || 1, "Marks", { min: 1, max: 20 }) };
  });
}
const state = (z) => (!z.published_at ? "draft" : z.closed || (z.closes_on && z.closes_on < today()) ? "closed" : "open");
const questionsOf = async (q, id) => (await q("SELECT id, seq, question, options, answer, marks FROM quiz_questions WHERE quiz_id=$1 ORDER BY seq, id", [id])).map((r) => ({ ...r, options: JSON.parse(r.options) }));

export function quizRoutes(api, { db }) {
  const quiz = async (req) => {
    const z = await one(db.query, "SELECT * FROM quizzes WHERE id=$1 AND school_id=$2", [whole(req.params.id, "Test", { min: 1 }), req.user.school_id]);
    if (!z) throw new ApiError(404, "That test was not found.");
    if (!(await allowed(db, req.user, z.cls, z.section))) throw new ApiError(403, "This is not one of your classes.");
    return z;
  };
  const fields = (b) => ({
    cls: text(b.cls, "Class", { max: 12 }), section: text(b.section, "Section", { required: false, max: 12 }), subject: text(b.subject, "Subject", { max: 60 }), title: text(b.title, "Name of the test", { max: 100 }),
    minutes: whole(b.minutes || 20, "Minutes", { min: 1, max: 180 }), closes_on: b.closes_on ? date(b.closes_on, "Last day") : "",
  });
  const saveQuestions = async (q, schoolId, id, list) => {
    await q("DELETE FROM quiz_questions WHERE quiz_id=$1", [id]);
    for (const [i, x] of list.entries()) await q("INSERT INTO quiz_questions (school_id, quiz_id, seq, question, options, answer, marks) VALUES ($1,$2,$3,$4,$5,$6,$7)", [schoolId, id, i + 1, x.question, JSON.stringify(x.options), x.answer, x.marks]);
  };

  api.get("/quizzes", async (req, res) => {
    const rows = await db.query(`SELECT z.*, (SELECT count(*)::int FROM quiz_questions q WHERE q.quiz_id = z.id) AS questions, (SELECT COALESCE(sum(marks), 0)::int FROM quiz_questions q WHERE q.quiz_id = z.id) AS total,
      (SELECT count(*)::int FROM quiz_attempts a WHERE a.quiz_id = z.id AND a.submitted_at IS NOT NULL) AS done, (SELECT COALESCE(avg(score), 0)::float FROM quiz_attempts a WHERE a.quiz_id = z.id AND a.submitted_at IS NOT NULL) AS mean
      FROM quizzes z WHERE z.school_id=$1 ORDER BY z.id DESC LIMIT 200`, [req.user.school_id]);
    const out = [];
    for (const z of rows) {
      if (!(await allowed(db, req.user, z.cls, z.section))) continue;
      out.push({ id: z.id, title: z.title, subject: z.subject, cls: z.cls, section: z.section, minutes: z.minutes, closes_on: z.closes_on, state: state(z), questions: z.questions, total: z.total, done: z.done, average: pct(z.mean, z.total) });
    }
    res.json(out);
  });
  api.post("/quizzes", async (req, res) => {
    const f = fields(req.body);
    if (!(await allowed(db, req.user, f.cls, f.section))) throw new ApiError(403, "Only the owner, the principal or a teacher of this class can set a test for it.");
    const list = questionsFrom(req.body.questions);
    const id = await db.tx(async (q) => {
      const z = await one(q, "INSERT INTO quizzes (school_id, cls, section, subject, title, minutes, closes_on, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id", [req.user.school_id, f.cls, f.section, f.subject, f.title, f.minutes, f.closes_on, req.user.id]);
      await saveQuestions(q, req.user.school_id, z.id, list);
      await audit(q, req.user, "quiz.created", "quiz", z.id, { title: f.title, cls: classOf(f) });
      return z.id;
    });
    res.json({ ok: true, id });
  });
  /* The questions with their answers, who has taken it and how each question went. */
  api.get("/quizzes/:id", async (req, res) => {
    const z = await quiz(req);
    const questions = await questionsOf(db.query, z.id);
    const total = questions.reduce((t, q) => t + q.marks, 0);
    const attempts = await db.query(`SELECT a.student_id, s.name, a.score, a.submitted_at, a.late, a.answers FROM quiz_attempts a JOIN students s ON s.id = a.student_id
      WHERE a.quiz_id=$1 AND a.submitted_at IS NOT NULL ORDER BY a.score DESC, s.name`, [z.id]);
    const sheets = attempts.map((a) => JSON.parse(a.answers));
    const klass = await db.query(`SELECT id, name FROM students WHERE school_id=$1 AND active AND cls=$2 ${z.section ? "AND section=$3" : ""} ORDER BY name`, z.section ? [req.user.school_id, z.cls, z.section] : [req.user.school_id, z.cls]);
    res.json({
      id: z.id, title: z.title, subject: z.subject, cls: z.cls, section: z.section, minutes: z.minutes, closes_on: z.closes_on, state: state(z), total,
      questions: questions.map((q, i) => ({ ...q, right: pct(sheets.filter((s) => s[i] === q.answer).length, sheets.length) })),
      results: attempts.map(({ student_id, name, score, submitted_at, late }) => ({ student_id, name, score, percent: pct(score, total), submitted_at, late })),
      waiting: klass.filter((s) => !attempts.some((a) => a.student_id === s.id)).map((s) => s.name),
    });
  });
  /* A test can be changed only until it is given to the class. */
  api.put("/quizzes/:id", async (req, res) => {
    const z = await quiz(req);
    if (z.published_at) throw new ApiError(409, "This test has been given to the class, so it cannot be changed. Make a new one instead.");
    const f = fields(req.body);
    if (!(await allowed(db, req.user, f.cls, f.section))) throw new ApiError(403, "This is not one of your classes.");
    const list = questionsFrom(req.body.questions);
    await db.tx(async (q) => {
      await q("UPDATE quizzes SET cls=$1, section=$2, subject=$3, title=$4, minutes=$5, closes_on=$6 WHERE id=$7", [f.cls, f.section, f.subject, f.title, f.minutes, f.closes_on, z.id]);
      await saveQuestions(q, req.user.school_id, z.id, list);
    });
    res.json({ ok: true });
  });
  api.post("/quizzes/:id/publish", async (req, res) => {
    const z = await quiz(req);
    if (z.published_at) throw new ApiError(409, "This test is already with the class.");
    await db.query("UPDATE quizzes SET published_at=now() WHERE id=$1", [z.id]);
    await audit(db.query, req.user, "quiz.published", "quiz", z.id, { title: z.title, cls: classOf(z) });
    res.json({ ok: true });
  });
  api.post("/quizzes/:id/close", async (req, res) => {
    const z = await quiz(req);
    await db.query("UPDATE quizzes SET closed=TRUE WHERE id=$1", [z.id]);
    res.json({ ok: true });
  });
  api.post("/quizzes/:id/delete", async (req, res) => {
    const z = await quiz(req);
    if (z.published_at) throw new ApiError(409, "A test that has been given to the class is kept. Close it instead.");
    await db.query("DELETE FROM quizzes WHERE id=$1", [z.id]);
    res.json({ ok: true });
  });
}

/* The student's side, reached through the parent app. router is the parent router; childOf(req) gives the parent's own child or refuses. */
export function parentQuizRoutes(router, { db, limit, childOf }) {
  const open = async (req, c) => {
    const z = await one(db.query, "SELECT * FROM quizzes WHERE id=$1 AND school_id=$2 AND cls=$3 AND (section='' OR section=$4) AND published_at IS NOT NULL", [whole(req.params.quiz, "Test", { min: 1 }), req.parent.school_id, c.cls, c.section]);
    if (!z) throw new ApiError(404, "That test was not found.");
    return z;
  };
  const left = (z, attempt) => Math.round(z.minutes * 60 - (Date.now() - new Date(attempt.started_at).getTime()) / 1000);
  const review = (questions, answers) => questions.map((q, i) => ({ question: q.question, options: q.options, marks: q.marks, yours: answers[i] ?? null, correct: q.answer }));

  /* Tests for the child's class: those still to take, one in progress, and those done with the score. */
  router.get("/children/:id/quizzes", async (req, res) => {
    const c = await childOf(req);
    const rows = await db.query(`SELECT z.*, (SELECT count(*)::int FROM quiz_questions q WHERE q.quiz_id = z.id) AS questions, (SELECT COALESCE(sum(marks), 0)::int FROM quiz_questions q WHERE q.quiz_id = z.id) AS total
      FROM quizzes z WHERE z.school_id=$1 AND z.cls=$2 AND (z.section='' OR z.section=$3) AND z.published_at IS NOT NULL ORDER BY z.id DESC LIMIT 100`, [req.parent.school_id, c.cls, c.section]);
    const attempts = await db.query("SELECT quiz_id, started_at, submitted_at, score FROM quiz_attempts WHERE student_id=$1", [c.id]);
    res.json(rows.map((z) => {
      const a = attempts.find((x) => x.quiz_id === z.id);
      return { id: z.id, title: z.title, subject: z.subject, minutes: z.minutes, closes_on: z.closes_on, questions: z.questions, total: z.total, open: state(z) === "open",
        status: a?.submitted_at ? "done" : a ? "started" : "new", score: a?.submitted_at ? a.score : null };
    }).filter((z) => z.open || z.status === "done"));
  });
  /* Starts the clock, or carries on a test already started. The answers are not sent. */
  router.post("/children/:id/quizzes/:quiz/start", limit("quiz", 60, 60), async (req, res) => {
    const c = await childOf(req);
    const z = await open(req, c);
    let attempt = await one(db.query, "SELECT id, started_at, submitted_at FROM quiz_attempts WHERE quiz_id=$1 AND student_id=$2", [z.id, c.id]);
    if (attempt?.submitted_at) throw new ApiError(409, "This test has already been handed in.");
    if (!attempt) {
      if (state(z) !== "open") throw new ApiError(409, "This test is closed.");
      attempt = await one(db.query, "INSERT INTO quiz_attempts (school_id, quiz_id, student_id) VALUES ($1,$2,$3) ON CONFLICT (quiz_id, student_id) DO UPDATE SET quiz_id=excluded.quiz_id RETURNING id, started_at, submitted_at", [req.parent.school_id, z.id, c.id]);
    }
    const questions = await questionsOf(db.query, z.id);
    res.json({ id: z.id, title: z.title, subject: z.subject, minutes: z.minutes, seconds_left: Math.max(0, left(z, attempt)), questions: questions.map(({ question, options, marks }) => ({ question, options, marks })) });
  });
  /* Handing in. Marked at once. Handed in after the time is up, it is still marked and the teacher is told it was late. */
  router.post("/children/:id/quizzes/:quiz/submit", async (req, res) => {
    const c = await childOf(req);
    const z = await open(req, c);
    const attempt = await one(db.query, "SELECT id, started_at, submitted_at FROM quiz_attempts WHERE quiz_id=$1 AND student_id=$2", [z.id, c.id]);
    if (!attempt) throw new ApiError(409, "Start the test first.");
    if (attempt.submitted_at) throw new ApiError(409, "This test has already been handed in.");
    const questions = await questionsOf(db.query, z.id);
    const given = Array.isArray(req.body.answers) ? req.body.answers : [];
    const answers = questions.map((q, i) => (Number.isInteger(given[i]) && given[i] >= 0 && given[i] < q.options.length ? given[i] : null));
    const score = questions.reduce((t, q, i) => t + (answers[i] === q.answer ? q.marks : 0), 0);
    const late = left(z, attempt) < -GRACE;
    const rows = await db.query("UPDATE quiz_attempts SET submitted_at=now(), answers=$1, score=$2, late=$3 WHERE id=$4 AND submitted_at IS NULL RETURNING id", [JSON.stringify(answers), score, late, attempt.id]);
    if (!rows.length) throw new ApiError(409, "This test has already been handed in.");
    res.json({ ok: true, score, total: questions.reduce((t, q) => t + q.marks, 0), late, review: review(questions, answers) });
  });
  /* After handing in: each question, the answer given and the right one. */
  router.get("/children/:id/quizzes/:quiz/result", async (req, res) => {
    const c = await childOf(req);
    const z = await open(req, c);
    const attempt = await one(db.query, "SELECT score, answers, late FROM quiz_attempts WHERE quiz_id=$1 AND student_id=$2 AND submitted_at IS NOT NULL", [z.id, c.id]);
    if (!attempt) throw new ApiError(404, "This test has not been handed in yet.");
    const questions = await questionsOf(db.query, z.id);
    res.json({ title: z.title, subject: z.subject, score: attempt.score, total: questions.reduce((t, q) => t + q.marks, 0), late: attempt.late, review: review(questions, JSON.parse(attempt.answers)) });
  });
}
