/*
 * What School247 itself needs, across all schools: the team console.
 * Its people are named by email on the server (PLATFORM_ADMINS). A school cannot make itself one.
 * They can see how every school is doing, pause a school, help an owner back in, and look at a school
 * as its owner sees it without being able to change anything there. Everything they do is written down,
 * and what touches a school is also written in that school's own Activity, where the school can read it.
 */
import { ApiError, bad, text, today, whole, hashPassword, tempPassword } from "./util.js";

const TZ = process.env.SCHOOL_TZ || "Asia/Kolkata";
export const PAUSED = "This school's account is paused. Please contact School247.";
const emails = (env) => (env.PLATFORM_ADMINS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
export const isPlatformAdmin = (env, email) => emails(env).includes(String(email || "").toLowerCase());

const month = () => today().slice(0, 8) + "01";
const daysAgo = (n) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(Date.now() - n * 864e5));
/* The first day of next month, when the message count starts again. */
const resets = () => { const [y, m] = today().split("-").map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; };
// Counted when WhatsApp accepts the message. One that Meta later reports as failed stops counting.
const BILLED = `count(*) FILTER (WHERE m.billed AND m.status='sent' AND (m.sent_at AT TIME ZONE '${TZ}')::date >= $1::date)::int`;

/* WhatsApp is part of one subscription: School247 pays for messages on its shared number, so each school has a monthly allowance. */
export function createUsage({ db, env }) {
  const standard = Number(env.MESSAGE_ALLOWANCE) > 0 ? Math.floor(Number(env.MESSAGE_ALLOWANCE)) : 3000;
  async function of(schoolId) {
    const row = (await db.query(`SELECT s.message_allowance, (SELECT ${BILLED} FROM messages m WHERE m.school_id = s.id) AS used FROM schools s WHERE s.id=$2`, [month(), schoolId]))[0];
    const allowance = row.message_allowance ?? standard;
    return { used: row.used, allowance, left: Math.max(0, allowance - row.used), resets: resets() };
  }
  return { of, standard, resets };
}

/*
 * Measures every request, for the console's speed figures and its Problems page.
 * Each school gets one line a day (how many requests, how long they took). A request that was slow or crashed gets a line of its own.
 * Nothing is written while a request is being answered: it is saved afterwards, or at the start of the next request.
 */
export function createWatch({ db, env }) {
  const slow = env.SLOW_REQUEST_MS === undefined || env.SLOW_REQUEST_MS === "" ? 2000 : Number(env.SLOW_REQUEST_MS);
  const notes = [];
  const counts = new Map();
  let last = 0;
  let running = Promise.resolve();
  // Numbers, links and names in an address are replaced, so no student, parent or private link can be read from the log.
  const shape = (path) => path.split("/").map((part) => (part === "" || /^[a-z-]{1,20}$/.test(part) ? part : ":id")).join("/").slice(0, 120);

  async function write(force) {
    if (!notes.length && !counts.size) return;
    if (!force && !notes.length && Date.now() - last < 10000) return;
    last = Date.now();
    const rows = notes.splice(0, 50);
    const sums = [...counts];
    counts.clear();
    try {
      for (const r of rows) await db.query("INSERT INTO request_log (method, path, status, ms, school_id, note) VALUES ($1,$2,$3,$4,$5,$6)", [r.method, r.path, r.status, r.ms, r.school, r.note]);
      for (const [key, c] of sums) {
        const [day, school] = key.split("|");
        await db.query(`INSERT INTO request_stats (day, school_id, n, ms, slow, errors) VALUES ($1,$2,$3,$4,$5,$6)
          ON CONFLICT (day, school_id) DO UPDATE SET n = request_stats.n + excluded.n, ms = request_stats.ms + excluded.ms, slow = request_stats.slow + excluded.slow, errors = request_stats.errors + excluded.errors`,
        [day, Number(school), c.n, c.ms, c.slow, c.errors]);
      }
      if (Math.random() < 0.01) {
        await db.query("DELETE FROM request_log WHERE at < now() - interval '30 days'");
        await db.query("DELETE FROM request_stats WHERE day < $1", [daysAgo(90)]);
      }
    } catch (err) { console.error("Request log:", err.message); }
  }
  const flush = (force = false) => (running = running.then(() => write(force)));

  function middleware(req, res, next) {
    // The timer is meant to take most of a minute, so it is not measured as a person waiting.
    // Nor is the small "has anything changed" question that every open screen asks every few seconds.
    if (!req.path.startsWith("/api") || req.path.startsWith("/api/cron/") || /\/live$/.test(req.path)) return next();
    flush(); // whatever the last request left unsaved
    const started = Date.now();
    const path = shape(req.path); // read now: inside a router the request's path is cut short
    res.on("finish", () => {
      const ms = Date.now() - started;
      const school = req.user?.home_school ?? req.user?.school_id ?? req.parent?.school_id ?? 0;
      const failed = res.statusCode >= 500;
      const key = `${today()}|${school}`;
      const c = counts.get(key) || { n: 0, ms: 0, slow: 0, errors: 0 };
      counts.set(key, { n: c.n + 1, ms: c.ms + ms, slow: c.slow + (ms >= slow ? 1 : 0), errors: c.errors + (failed ? 1 : 0) });
      if ((ms >= slow || failed) && notes.length < 200) notes.push({ method: req.method, path, status: res.statusCode, ms, school, note: String(res.locals.failure || "") });
      flush();
    });
    next();
  }
  return { middleware, flush, slow };
}

export function platformRoutes(api, { db, env, usage, watch, live, shared, ask, sessionOf }) {
  /* The console is closed while looking at a school in support view, so the two are never mixed up. */
  const only = (req, _res, next) => next(isPlatformAdmin(env, req.user.email) && !req.user.support ? undefined : new ApiError(403, "Only School247 can open this."));
  const school = async (req) => {
    const row = (await db.query("SELECT id, name, suspended_at FROM schools WHERE id=$1", [whole(req.params.id, "School", { min: 1 })]))[0];
    if (!row) throw new ApiError(404, "School not found.");
    return row;
  };
  /* tell: also written in the school's own Activity. */
  async function record(req, action, target, detail = "", tell = false) {
    await db.query("INSERT INTO platform_events (user_id, action, school_id, detail) VALUES ($1,$2,$3,$4)", [req.user.id, action, target.id, String(detail).slice(0, 300)]);
    if (tell) await db.query("INSERT INTO audit_events (school_id, action, entity, entity_id, detail) VALUES ($1,$2,'school',$1,$3)", [target.id, action, JSON.stringify(detail ? { note: detail } : {})]);
    await live?.bump(target.id, false); // the school's own screens, and the team's, show it at once
  }

  /* Every school on one page: how much it is used, what is going wrong, how fast it is, and its allowance. */
  api.get("/platform/schools", only, async (_req, res) => {
    await watch.flush(true);
    const started = Date.now();
    await db.query("SELECT 1");
    const database = Date.now() - started;
    const since = daysAgo(6);
    const rows = await db.query(`SELECT s.id, s.name, s.slug, s.suspended_at, s.suspended_reason, s.message_allowance,
      (SELECT count(*)::int FROM students st WHERE st.school_id = s.id AND st.active) AS students,
      (SELECT count(*)::int FROM users u WHERE u.school_id = s.id AND u.active) AS staff,
      (SELECT count(*)::int FROM parent_accounts p WHERE p.school_id = s.id AND p.password_hash <> '') AS parents,
      GREATEST((SELECT max(a.created_at) FROM audit_events a WHERE a.school_id = s.id AND a.action NOT LIKE 'support.%'),
        (SELECT max(x.expires_at) - interval '14 days' FROM sessions x JOIN users u ON u.id = x.user_id WHERE u.school_id = s.id AND x.support_school IS NULL)) AS last_used,
      (SELECT count(*)::int FROM attendance t WHERE t.school_id = s.id AND t.date = $2) AS marked_today,
      (SELECT ${BILLED} FROM messages m WHERE m.school_id = s.id) AS used,
      (SELECT count(*)::int FROM messages m WHERE m.school_id = s.id AND m.status = 'failed' AND m.created_at > now() - interval '7 days') AS failed_messages,
      (SELECT count(*)::int FROM messages m WHERE m.school_id = s.id AND m.status = 'ready') AS waiting,
      (SELECT count(*)::int FROM automations a WHERE a.school_id = s.id AND a.enabled) AS automations,
      (SELECT count(*)::int FROM automation_runs r WHERE r.school_id = s.id AND r.failed AND r.ran_at > now() - interval '7 days') AS failed_runs,
      (SELECT COALESCE(sum(q.n), 0)::int FROM request_stats q WHERE q.school_id = s.id AND q.day >= $3) AS requests,
      (SELECT COALESCE(sum(q.ms), 0)::bigint FROM request_stats q WHERE q.school_id = s.id AND q.day >= $3) AS spent,
      (SELECT COALESCE(sum(q.slow), 0)::int FROM request_stats q WHERE q.school_id = s.id AND q.day >= $3) AS slow,
      (SELECT COALESCE(sum(q.errors), 0)::int FROM request_stats q WHERE q.school_id = s.id AND q.day >= $3) AS errors,
      (SELECT u.name FROM users u WHERE u.school_id = s.id AND u.role = 'owner' AND u.active ORDER BY u.id LIMIT 1) AS owner,
      (SELECT u.email FROM users u WHERE u.school_id = s.id AND u.role = 'owner' AND u.active ORDER BY u.id LIMIT 1) AS owner_email
      FROM schools s ORDER BY s.name, s.id`, [month(), today(), since]);
    const week = Date.now() - 7 * 864e5;
    const schools = rows.map((r) => ({
      id: r.id, name: r.name, slug: r.slug, owner: r.owner || "", ownerEmail: r.owner_email || "", students: r.students, staff: r.staff, parents: r.parents,
      lastUsed: r.last_used, active: Boolean(r.last_used && new Date(r.last_used).getTime() > week), markedToday: r.marked_today,
      used: r.used, allowance: r.message_allowance ?? usage.standard, custom: r.message_allowance !== null,
      failedMessages: r.failed_messages, waiting: r.waiting, automations: r.automations, failedRuns: r.failed_runs,
      requests: r.requests, speed: r.requests ? Math.round(Number(r.spent) / r.requests) : null, slow: r.slow, errors: r.errors,
      paused: Boolean(r.suspended_at), pausedReason: r.suspended_reason,
    }));
    const sum = (k) => schools.reduce((t, s) => t + s[k], 0);
    const all = (await db.query("SELECT COALESCE(sum(n), 0)::int AS n, COALESCE(sum(ms), 0)::bigint AS ms, COALESCE(sum(slow), 0)::int AS slow, COALESCE(sum(errors), 0)::int AS errors FROM request_stats WHERE day >= $1", [since]))[0];
    const timer = (await db.query("SELECT value, at FROM platform_notes WHERE key='timer'"))[0];
    let ran = null;
    try { ran = timer ? { at: timer.at, ...JSON.parse(timer.value) } : null; } catch { /* shown as never run */ }
    res.json({
      schools, standard: usage.standard, resets: usage.resets(), shared, used: sum("used"),
      totals: { schools: schools.length, active: schools.filter((s) => s.active).length, paused: schools.filter((s) => s.paused).length, students: sum("students"), staff: sum("staff"), parents: sum("parents"),
        requests: all.n, speed: all.n ? Math.round(Number(all.ms) / all.n) : null, slow: all.slow, errors: all.errors },
      system: { database, slowAfter: watch.slow, timer: { on: Boolean(env.CRON_SECRET?.trim()), ran }, keys: Boolean(env.CHANNEL_SECRET?.trim()), ask,
        signup: env.SIGNUP_CODE ? "code" : env.NODE_ENV === "production" ? "closed" : "open" },
    });
  });

  /* What is going wrong anywhere: messages that failed, automations that stopped, and requests that were slow or crashed. */
  api.get("/platform/problems", only, async (_req, res) => {
    await watch.flush(true);
    res.json({
      slowAfter: watch.slow,
      messages: await db.query(`SELECT s.name AS school, m.kind, COALESCE(m.error, '') AS error, count(*)::int AS n, max(m.created_at) AS last FROM messages m JOIN schools s ON s.id = m.school_id
        WHERE m.status = 'failed' AND m.created_at > now() - interval '7 days' GROUP BY s.name, m.kind, m.error ORDER BY max(m.created_at) DESC LIMIT 50`),
      runs: await db.query(`SELECT r.id, s.name AS school, r.key, r.ran_at FROM automation_runs r JOIN schools s ON s.id = r.school_id
        WHERE r.failed AND r.ran_at > now() - interval '7 days' ORDER BY r.id DESC LIMIT 50`),
      requests: await db.query(`SELECT q.id, q.at, q.method, q.path, q.status, q.ms, q.note, COALESCE(s.name, '') AS school FROM request_log q LEFT JOIN schools s ON s.id = q.school_id
        WHERE q.at > now() - interval '7 days' ORDER BY q.at DESC, q.id DESC LIMIT 60`),
      pages: await db.query(`SELECT q.method, q.path, count(*)::int AS n, round(avg(q.ms))::int AS average, max(q.ms)::int AS worst, (count(*) FILTER (WHERE q.status >= 500))::int AS errors
        FROM request_log q WHERE q.at > now() - interval '7 days' GROUP BY q.method, q.path ORDER BY count(*) DESC, max(q.ms) DESC LIMIT 15`),
    });
  });

  api.get("/platform/events", only, async (_req, res) => res.json(await db.query(`SELECT e.id, e.action, e.detail, e.created_at, u.name AS who, COALESCE(s.name, '') AS school
    FROM platform_events e JOIN users u ON u.id = e.user_id LEFT JOIN schools s ON s.id = e.school_id ORDER BY e.id DESC LIMIT 100`)));

  /* allowance: a number of messages a month, or null to go back to the standard one. */
  api.put("/platform/schools/:id", only, async (req, res) => {
    const target = await school(req);
    const allowance = req.body.allowance === null || req.body.allowance === "" ? null : whole(req.body.allowance, "Allowance", { max: 1_000_000 });
    await db.query("UPDATE schools SET message_allowance=$1 WHERE id=$2", [allowance, target.id]);
    await record(req, "support.allowance", target, allowance === null ? "Back to the standard allowance" : `${allowance} messages a month`);
    res.json({ ok: true });
  });

  /* A paused school cannot sign in, and nothing is sent for it. Its records stay exactly as they are. */
  api.post("/platform/schools/:id/pause", only, async (req, res) => {
    const target = await school(req);
    if (target.id === req.user.school_id) throw bad("You cannot pause the school you are signed in to.");
    const reason = text(req.body.reason, "Reason", { max: 200 });
    await db.query("UPDATE schools SET suspended_at = now(), suspended_reason = $1 WHERE id = $2", [reason, target.id]);
    await record(req, "support.paused", target, reason, true);
    res.json({ ok: true });
  });
  api.post("/platform/schools/:id/resume", only, async (req, res) => {
    const target = await school(req);
    await db.query("UPDATE schools SET suspended_at = NULL, suspended_reason = '' WHERE id = $1", [target.id]);
    await record(req, "support.resumed", target, "", true);
    res.json({ ok: true });
  });

  /* An owner who cannot get in is given a temporary password, shown once, to be passed on by phone. They must choose their own at once. */
  api.post("/platform/schools/:id/owner-password", only, async (req, res) => {
    const target = await school(req);
    const owner = (await db.query("SELECT id, name, email FROM users WHERE school_id=$1 AND role='owner' AND active ORDER BY id LIMIT 1", [target.id]))[0];
    if (!owner) throw new ApiError(404, "This school has no owner login.");
    if (owner.id === req.user.id) throw bad("That is your own login. Change your password from your name at the top of the screen.");
    const password = tempPassword();
    const hash = await hashPassword(password);
    await db.tx(async (q) => {
      await q("UPDATE users SET password_hash=$1, must_change=TRUE WHERE id=$2", [hash, owner.id]);
      await q("DELETE FROM sessions WHERE user_id=$1", [owner.id]);
    });
    await record(req, "support.owner_password", target, owner.name, true);
    res.json({ password, name: owner.name, email: owner.email });
  });

  /* Support view: this sign-in now shows the chosen school as its owner sees it. Nothing can be changed there. */
  api.post("/platform/schools/:id/support", only, async (req, res) => {
    const target = await school(req);
    if (target.id === req.user.school_id) throw bad("That is your own school. Open it from the menu.");
    await db.query("UPDATE sessions SET support_school=$1 WHERE token_hash=$2", [target.id, sessionOf(req)]);
    await record(req, "support.opened", target, "", true);
    res.json({ ok: true, school: target.name });
  });
  api.post("/platform/support/exit", async (req, res) => {
    if (!isPlatformAdmin(env, req.user.email)) throw new ApiError(403, "Only School247 can open this.");
    await db.query("UPDATE sessions SET support_school=NULL WHERE token_hash=$1", [sessionOf(req)]);
    res.json({ ok: true });
  });
}
