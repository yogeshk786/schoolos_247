/*
 * What School247 itself needs, across all schools.
 * WhatsApp is part of one subscription: messages go from School247's shared number and School247 pays Meta for them.
 * So each school has a monthly allowance of those messages, and School247's own people can see and change it.
 */
import { ApiError, today, whole } from "./util.js";
import { audit } from "./access.js";

const TZ = process.env.SCHOOL_TZ || "Asia/Kolkata";
const emails = (env) => (env.PLATFORM_ADMINS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
/* School247's own people are named by email on the server. A school cannot make itself one. */
export const isPlatformAdmin = (env, email) => emails(env).includes(String(email || "").toLowerCase());

export function createUsage({ db, env }) {
  const standard = Number(env.MESSAGE_ALLOWANCE) > 0 ? Math.floor(Number(env.MESSAGE_ALLOWANCE)) : 3000;
  const month = () => today().slice(0, 8) + "01";
  /* The first day of next month, when the count starts again. */
  const resets = () => { const [y, m] = today().split("-").map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; };
  // Counted when WhatsApp accepts the message. One that Meta later reports as failed stops counting.
  const COUNT = `count(*) FILTER (WHERE m.billed AND m.status='sent' AND (m.sent_at AT TIME ZONE '${TZ}')::date >= $1::date)::int`;

  async function of(schoolId) {
    const row = (await db.query(`SELECT s.message_allowance, (SELECT ${COUNT} FROM messages m WHERE m.school_id = s.id) AS used FROM schools s WHERE s.id=$2`, [month(), schoolId]))[0];
    const allowance = row.message_allowance ?? standard;
    return { used: row.used, allowance, left: Math.max(0, allowance - row.used), resets: resets() };
  }
  async function all() {
    const rows = await db.query(`SELECT s.id, s.name, s.message_allowance,
      (SELECT count(*)::int FROM students st WHERE st.school_id = s.id AND st.active) AS students,
      (SELECT ${COUNT} FROM messages m WHERE m.school_id = s.id) AS used
      FROM schools s ORDER BY s.name, s.id`, [month()]);
    return rows.map((r) => ({ id: r.id, name: r.name, students: r.students, used: r.used, allowance: r.message_allowance ?? standard, custom: r.message_allowance !== null }));
  }
  return { of, all, standard, resets };
}

export function platformRoutes(api, { db, env, usage, shared }) {
  const only = (req, _res, next) => next(isPlatformAdmin(env, req.user.email) ? undefined : new ApiError(403, "Only School247 can open this."));

  api.get("/platform/schools", only, async (_req, res) => {
    const schools = await usage.all();
    res.json({ schools, standard: usage.standard, resets: usage.resets(), shared, used: schools.reduce((t, s) => t + s.used, 0) });
  });
  /* allowance: a number of messages a month, or null to go back to the standard one. */
  api.put("/platform/schools/:id", only, async (req, res) => {
    const id = whole(req.params.id, "School", { min: 1 });
    const allowance = req.body.allowance === null || req.body.allowance === "" ? null : whole(req.body.allowance, "Allowance", { max: 1_000_000 });
    const rows = await db.query("UPDATE schools SET message_allowance=$1 WHERE id=$2 RETURNING name", [allowance, id]);
    if (!rows.length) throw new ApiError(404, "School not found.");
    await audit(db.query, req.user, "platform.allowance_changed", "school", id, { school: rows[0].name, allowance });
    res.json({ ok: true });
  });
}
