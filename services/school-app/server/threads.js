/* Messages between a parent and the school about one child. A parent writes from the parent app; the class teacher,
   the office, the principal or the owner replies. Phone numbers are never shown to a teacher, nor a teacher's to a parent. */
import { ApiError, bad, text, whole } from "./util.js";
import { teaches } from "./access.js";

const one = async (q, sql, params) => (await q(sql, params))[0];
const ROLE = { owner: "Owner", principal: "Principal", staff: "School office", teacher: "Teacher" };
const LIST = `SELECT t.id, t.subject, t.closed, t.last_at, t.student_id, s.name AS student, s.cls, s.section, g.name AS parent,
  (SELECT m.body FROM thread_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last,
  (SELECT m.from_parent FROM thread_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_from_parent
  FROM threads t JOIN students s ON s.id = t.student_id JOIN guardians g ON g.id = t.guardian_id`;
const messagesOf = (q, id) => q(`SELECT m.id, m.from_parent, m.body, m.created_at, m.seen_at, u.name, u.role FROM thread_messages m LEFT JOIN users u ON u.id = m.user_id
  WHERE m.thread_id=$1 ORDER BY m.id`, [id]);
const shape = (m) => ({ id: m.id, from_parent: m.from_parent, body: m.body, at: m.created_at, seen: Boolean(m.seen_at), by: m.from_parent ? "" : `${m.name || "School"} (${ROLE[m.role] || "School"})` });
const body = (value) => text(value, "Message", { max: 1000 });

/* How many conversations are waiting for the school to answer, for the people who may answer them. */
export async function waiting(q, user) {
  const rows = await q(`${LIST} WHERE t.school_id=$1 AND NOT t.closed`, [user.school_id]);
  const mine = user.role === "teacher" ? await teaches(q, user) : () => true;
  return rows.filter((t) => t.last_from_parent && mine(t)).length;
}

export function threadRoutes(api, { db }) {
  const visible = async (req) => (req.user.role === "teacher" ? teaches(db.query, req.user) : () => true);
  const thread = async (req) => {
    const t = await one(db.query, `${LIST} WHERE t.id=$1 AND t.school_id=$2`, [whole(req.params.id, "Conversation", { min: 1 }), req.user.school_id]);
    if (!t || !(await visible(req))(t)) throw new ApiError(404, "That conversation was not found.");
    return t;
  };
  /* Every conversation the person may answer: a teacher's own classes, or the whole school. Those waiting come first. */
  api.get("/threads", async (req, res) => {
    const rows = (await db.query(`${LIST} WHERE t.school_id=$1 ORDER BY t.closed, t.last_at DESC LIMIT 300`, [req.user.school_id])).filter(await visible(req));
    const unread = await db.query("SELECT thread_id, count(*)::int AS n FROM thread_messages WHERE school_id=$1 AND from_parent AND seen_at IS NULL GROUP BY thread_id", [req.user.school_id]);
    res.json(rows.map((t) => ({ ...t, waiting: Boolean(t.last_from_parent) && !t.closed, unread: unread.find((u) => u.thread_id === t.id)?.n || 0 })));
  });
  api.get("/threads/waiting", async (req, res) => res.json({ count: await waiting(db.query, req.user) }));
  /* Opening a conversation marks the parent's messages as seen. */
  api.get("/threads/:id", async (req, res) => {
    const t = await thread(req);
    const messages = await messagesOf(db.query, t.id);
    if (!req.user.support) await db.query("UPDATE thread_messages SET seen_at=now() WHERE thread_id=$1 AND from_parent AND seen_at IS NULL", [t.id]);
    res.json({ ...t, messages: messages.map(shape) });
  });
  api.post("/threads/:id/messages", async (req, res) => {
    const t = await thread(req);
    if (t.closed) throw new ApiError(409, "This conversation is closed. Open it again to reply.");
    await db.tx(async (q) => {
      await q("INSERT INTO thread_messages (school_id, thread_id, from_parent, user_id, body) VALUES ($1,$2,FALSE,$3,$4)", [req.user.school_id, t.id, req.user.id, body(req.body.body)]);
      await q("UPDATE threads SET last_at=now() WHERE id=$1", [t.id]);
    });
    res.json({ ok: true });
  });
  api.post("/threads/:id/close", async (req, res) => {
    const t = await thread(req);
    await db.query("UPDATE threads SET closed=$1 WHERE id=$2", [req.body.closed !== false, t.id]);
    res.json({ ok: true });
  });
  /* The school writes first, to a parent who uses the parent app. */
  api.post("/threads", async (req, res) => {
    const school = req.user.school_id;
    const student = await one(db.query, "SELECT id, cls, section FROM students WHERE id=$1 AND school_id=$2", [whole(req.body.student_id, "Student", { min: 1 }), school]);
    if (!student || !(await visible(req))(student)) throw new ApiError(404, "That student was not found.");
    const parent = await one(db.query, `SELECT l.guardian_id FROM student_guardians l JOIN parent_accounts p ON p.guardian_id = l.guardian_id AND p.password_hash <> ''
      WHERE l.student_id=$1 AND l.school_id=$2 AND l.verified_at IS NOT NULL ORDER BY l.is_primary DESC LIMIT 1`, [student.id, school]);
    if (!parent) throw bad("This child's parent does not use the parent app yet, so they would not see the message.");
    const subject = text(req.body.subject, "Subject", { max: 100 });
    const first = body(req.body.body);
    const id = await db.tx(async (q) => {
      const t = await one(q, "INSERT INTO threads (school_id, student_id, guardian_id, subject) VALUES ($1,$2,$3,$4) RETURNING id", [school, student.id, parent.guardian_id, subject]);
      await q("INSERT INTO thread_messages (school_id, thread_id, from_parent, user_id, body) VALUES ($1,$2,FALSE,$3,$4)", [school, t.id, req.user.id, first]);
      return t.id;
    });
    res.json({ ok: true, id });
  });
}

/* The parent's side. router is the parent app's router, where req.parent is the signed-in guardian. */
export function parentThreadRoutes(router, { db, limit }) {
  const mine = async (req) => {
    const t = await one(db.query, `${LIST} WHERE t.id=$1 AND t.guardian_id=$2 AND t.school_id=$3`, [whole(req.params.id, "Conversation", { min: 1 }), req.parent.id, req.parent.school_id]);
    if (!t) throw new ApiError(404, "That conversation was not found.");
    return t;
  };
  router.get("/threads", async (req, res) => {
    const rows = await db.query(`${LIST} WHERE t.guardian_id=$1 AND t.school_id=$2 ORDER BY t.last_at DESC LIMIT 100`, [req.parent.id, req.parent.school_id]);
    const unread = await db.query(`SELECT m.thread_id, count(*)::int AS n FROM thread_messages m JOIN threads t ON t.id = m.thread_id
      WHERE t.guardian_id=$1 AND NOT m.from_parent AND m.seen_at IS NULL GROUP BY m.thread_id`, [req.parent.id]);
    res.json(rows.map(({ id, subject, closed, last_at, student_id, student, last }) => ({ id, subject, closed, last_at, student_id, student, last, unread: unread.find((u) => u.thread_id === id)?.n || 0 })));
  });
  router.get("/threads/:id", async (req, res) => {
    const t = await mine(req);
    const messages = await messagesOf(db.query, t.id);
    await db.query("UPDATE thread_messages SET seen_at=now() WHERE thread_id=$1 AND NOT from_parent AND seen_at IS NULL", [t.id]);
    res.json({ id: t.id, subject: t.subject, closed: t.closed, student: t.student, messages: messages.map(shape) });
  });
  router.post("/threads", limit("thread", 20, 60), async (req, res) => {
    const studentId = whole(req.body.student_id, "Child", { min: 1 });
    if (!(await one(db.query, "SELECT 1 FROM student_guardians WHERE guardian_id=$1 AND student_id=$2 AND school_id=$3 AND verified_at IS NOT NULL", [req.parent.id, studentId, req.parent.school_id]))) {
      throw new ApiError(404, "That child was not found.");
    }
    const subject = text(req.body.subject, "Subject", { max: 100 });
    const first = body(req.body.body);
    const id = await db.tx(async (q) => {
      const t = await one(q, "INSERT INTO threads (school_id, student_id, guardian_id, subject) VALUES ($1,$2,$3,$4) RETURNING id", [req.parent.school_id, studentId, req.parent.id, subject]);
      await q("INSERT INTO thread_messages (school_id, thread_id, from_parent, body) VALUES ($1,$2,TRUE,$3)", [req.parent.school_id, t.id, first]);
      return t.id;
    });
    res.json({ ok: true, id });
  });
  router.post("/threads/:id/messages", limit("thread", 60, 60), async (req, res) => {
    const t = await mine(req);
    if (t.closed) throw new ApiError(409, "The school has closed this conversation. Start a new one if you need to.");
    await db.tx(async (q) => {
      await q("INSERT INTO thread_messages (school_id, thread_id, from_parent, body) VALUES ($1,$2,TRUE,$3)", [req.parent.school_id, t.id, body(req.body.body)]);
      await q("UPDATE threads SET last_at=now() WHERE id=$1", [t.id]);
    });
    res.json({ ok: true });
  });
}
