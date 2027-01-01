import express from "express";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ApiError, bad, text, whole, oneOf, date, token, sha, today, hashPassword, checkPassword } from "./util.js";
import { compose, variables } from "./templates.js";
import { settle } from "./ledger.js";
import { allowed, can, teacherGate, teaches, audit } from "./access.js";
import { peopleRoutes } from "./people.js";
import { publicEnquiryRoutes, admissionRoutes } from "./admissions.js";
import { attendanceRoutes } from "./attendance.js";
import { feeRoutes } from "./fees.js";
import { noticeRoutes, reaches, current } from "./notices.js";
import { academicRoutes, parseScale } from "./academics.js";
import { parentRoutes, inviteRoutes } from "./parents.js";
import { notify } from "./notify.js";
import { todayRoutes } from "./today.js";
import { finalRoutes } from "./final.js";
import { automationRoutes, createRunner } from "./automations.js";
import { createOutbox, NOT_CANCELLED } from "./outbox.js";
import { createChannels } from "./channels.js";
import { createUsage, createWatch, platformRoutes, isPlatformAdmin, PAUSED } from "./platform.js";
import { createLive } from "./live.js";
import { fileRoutes, listFiles } from "./files.js";
import { certificateRoutes } from "./certificates.js";
import { timetableRoutes } from "./timetable.js";
import { syllabusRoutes } from "./syllabus.js";
import { staffworkRoutes } from "./staffwork.js";
import { expenseRoutes } from "./expenses.js";
import { analyticsRoutes } from "./analytics.js";
import { threadRoutes } from "./threads.js";
import { quizRoutes } from "./quizzes.js";
import { storeRoutes } from "./store.js";
import { performanceRoutes } from "./performance.js";
import { seatingRoutes } from "./seating.js";
import { askRoutes, createAssistant } from "./ask.js";
import { eventRoutes } from "./events.js";
import { createInfo } from "./info.js";
import { erpRoutes } from "./erp.js";

const MODES = ["Cash", "UPI", "Cheque", "Bank transfer", "Online"];
const SESSION_DAYS = 14;

export function createApp({ db, sender = { mode: "link" }, env = process.env, distDir, assistant = createAssistant(env), fetcher, mailer }) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", Number(env.TRUST_PROXY || 0));
  const watch = createWatch({ db, env });
  const live = createLive({ db, env });
  app.use(watch.middleware);
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data: https://www.facebook.com; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; frame-ancestors 'none'; "
        // Facebook's sign-in window, used only on the Channels page to connect WhatsApp.
        + "script-src 'self' https://connect.facebook.net; frame-src https://www.facebook.com https://web.facebook.com; connect-src 'self' https://www.facebook.com https://web.facebook.com",
    });
    if (req.path.startsWith("/api")) res.set("Cache-Control", "no-store");
    // Requiring JSON means other websites cannot post here with a plain form.
    if (req.path.startsWith("/api") && req.method !== "GET" && !/^application\/json\b/.test(req.get("content-type") || "")) {
      return res.status(415).json({ error: "Send JSON." });
    }
    next();
  });
  // The database cannot store the null character, so it is dropped from any text that arrives.
  // The raw bytes are kept for the WhatsApp webhook, whose signature is made over them.
  app.use(express.json({ limit: "2mb", verify: (req, _res, buf) => { if (req.url.startsWith("/api/whatsapp/")) req.raw = buf; }, reviver: (_key, v) => (typeof v === "string" ? v.replaceAll("\u0000", "") : v) }));

  const hits = new Map();
  // With failuresOnly, a successful try is given back, so a whole school can share one connection.
  const limit = (name, max, minutes, { failuresOnly = false } = {}) => (req, res, next) => {
    const key = `${name}:${req.ip}`;
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.until < now) hits.set(key, { n: 1, until: now + minutes * 60000 });
    else if (++entry.n > max) return res.status(429).json({ error: "Too many tries. Please wait and try again." });
    if (failuresOnly) { const counted = hits.get(key); res.on("finish", () => { if (res.statusCode < 400) counted.n--; }); }
    if (hits.size > 10000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
    next();
  };

  const one = async (q, sql, params) => (await q(sql, params))[0];
  const link = (req, path) => (env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "") + path;

  /* ---------- sign up, sign in ---------- */
  const cookie = (req, value, maxAge) =>
    `sid=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${req.secure || env.NODE_ENV === "production" ? "; Secure" : ""}`;
  async function startSession(req, res, userId) {
    const sid = token();
    await db.query("DELETE FROM sessions WHERE expires_at < now()");
    await db.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '${SESSION_DAYS} days')`, [sha(sid), userId]);
    res.append("Set-Cookie", cookie(req, sid, SESSION_DAYS * 86400));
  }
  const sid = (req) => /(?:^|;\s*)sid=([\w-]+)/.exec(req.get("cookie") || "")?.[1] || "";

  app.get("/health", async (_req, res) => {
    await db.query("SELECT 1");
    res.json({ ok: true });
  });

  app.post("/api/signup", limit("signup", 5, 60), async (req, res) => {
    const b = req.body;
    // On a public server only people given the code may create a school.
    if (env.NODE_ENV === "production" && !env.SIGNUP_CODE) throw new ApiError(403, "Sign up is closed.");
    if (env.SIGNUP_CODE && String(b.code ?? "").trim() !== env.SIGNUP_CODE.trim()) throw new ApiError(403, "Wrong sign-up code.");
    const school = text(b.school, "School name");
    const name = text(b.name, "Your name");
    const email = text(b.email, "Email").toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw bad("Enter a valid email.");
    const hash = await hashPassword(b.password);
    if (await one(db.query, "SELECT 1 FROM users WHERE email = $1", [email])) throw new ApiError(409, "That email already has an account.");
    const userId = await db.tx(async (q) => {
      const slug = `${school.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "school"}-${token().slice(0, 5).toLowerCase()}`;
      const s = await one(q, "INSERT INTO schools (name, slug) VALUES ($1, $2) RETURNING id", [school, slug]);
      return (await one(q, "INSERT INTO users (school_id, name, email, role, password_hash) VALUES ($1,$2,$3,'owner',$4) RETURNING id", [s.id, name, email, hash])).id;
    });
    await startSession(req, res, userId);
    res.json({ ok: true });
  });

  app.post("/api/login", limit("login", 10, 15, { failuresOnly: true }), async (req, res) => {
    const user = await one(db.query, "SELECT u.id, u.email, u.password_hash, sc.suspended_at FROM users u JOIN schools sc ON sc.id = u.school_id WHERE u.email = $1 AND u.active", [String(req.body.email || "").trim().toLowerCase()]);
    if (!user || !(await checkPassword(req.body.password, user.password_hash))) throw new ApiError(401, "Wrong email or password.");
    if (user.suspended_at && !isPlatformAdmin(env, user.email)) throw new ApiError(403, PAUSED);
    await startSession(req, res, user.id);
    res.json({ ok: true });
  });

  app.post("/api/logout", async (req, res) => {
    await db.query("DELETE FROM sessions WHERE token_hash = $1", [sha(sid(req))]);
    res.append("Set-Cookie", cookie(req, "", 0)).json({ ok: true });
  });

  /* ---------- public pages: enquiry form and a parent's fee statement ---------- */
  const schoolBySlug = async (slug) => {
    const s = await one(db.query, "SELECT id, name FROM schools WHERE slug = $1 AND suspended_at IS NULL", [slug]);
    if (!s) throw new ApiError(404, "School not found.");
    return s;
  };
  publicEnquiryRoutes(app, { db, limit, schoolBySlug, live });

  async function account(q, schoolId, studentId) {
    const student = await one(q, "SELECT * FROM students WHERE id = $1 AND school_id = $2", [studentId, schoolId]);
    if (!student) throw new ApiError(404, "Student not found.");
    const dues = await q("SELECT * FROM dues WHERE student_id = $1 AND school_id = $2", [student.id, schoolId]);
    const payments = await q("SELECT * FROM payments WHERE student_id = $1 AND school_id = $2 ORDER BY receipt_no", [student.id, schoolId]);
    return { student, payments, ...settle(dues, payments) };
  }

  app.get("/api/public/statement/:token", limit("statement", 60, 15), async (req, res) => {
    const s = await one(db.query, "SELECT id, school_id, cls, section FROM students WHERE share_token = $1", [req.params.token]);
    if (!s) throw new ApiError(404, "This link is not valid.");
    const school = await one(db.query, "SELECT name, address, phone, upi_id FROM schools WHERE id = $1", [s.school_id]);
    const a = await account(db.query, s.school_id, s.id);
    res.json({
      school, student: { name: a.student.name, cls: a.student.cls },
      lines: a.lines.map((l) => ({ title: l.title, net: l.net, open: l.open, due_date: l.due_date })),
      payments: a.payments.filter((p) => !p.cancelled_reason).map((p) => ({ receipt_no: p.receipt_no, amount: p.amount, mode: p.mode, date: p.date })),
      balance: a.balance, charged: a.charged,
      notices: (await current(db.query, s.school_id)).filter((n) => reaches(n.audience, s)).map(({ id, title, body }) => ({ id, title, body })),
    });
  });

  /* Parents have their own sign-in, so their routes come before the staff sign-in check. */
  app.locals.account = account;
  const info = createInfo({ db, assistant, env });
  app.use("/api/parent", parentRoutes({ db, limit, env, live, info }));
  info.phone(app, { limit });

  /* ---------- everything below needs a signed-in user ---------- */
  const api = express.Router();
  api.use(async (req, _res, next) => {
    const found = await one(db.query,
      `SELECT u.id, u.name, u.email, u.role, u.school_id, u.must_change, s.support_school, sc.suspended_at FROM sessions s JOIN users u ON u.id = s.user_id
       JOIN schools sc ON sc.id = u.school_id WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, [sha(sid(req))]);
    if (!found) throw new ApiError(401, "Please sign in.");
    const { support_school: viewing, suspended_at: paused, ...user } = found;
    const team = isPlatformAdmin(env, user.email);
    if (paused && !team) throw new ApiError(401, PAUSED);
    req.user = user;
    /* Support view: someone from School247 looking at another school as its owner sees it. They can look, and change nothing. */
    if (team && viewing && !user.must_change) {
      if (req.method !== "GET" && `${req.method} ${req.path}` !== "POST /platform/support/exit") throw new ApiError(403, "This is support view. You can look at this school, but not change anything in it.");
      req.user = { ...user, home_school: user.school_id, school_id: viewing, role: "owner", support: true };
    }
    // Someone given a temporary password can do nothing else until they choose their own.
    if (req.user.must_change && !["GET /me", "POST /me/password"].includes(`${req.method} ${req.path}`)) throw new ApiError(403, "Choose a new password first.");
    next();
  });
  api.use(teacherGate);
  api.use(live.staffAfter);
  /* The light question every open screen asks every few seconds: has anything changed since I last looked? */
  api.get("/live", async (req, res) => {
    const team = isPlatformAdmin(env, req.user.email) && !req.user.support;
    res.json(live.answer(team ? await live.everywhere() : (await live.row(req.user.school_id)).version));
  });

  api.post("/me/password", limit("password", 8, 15, { failuresOnly: true }), async (req, res) => {
    const { password_hash: stored } = await one(db.query, "SELECT password_hash FROM users WHERE id=$1", [req.user.id]);
    // 400, not 401: the session is fine, only the typed password is wrong.
    if (!(await checkPassword(req.body.current, stored))) throw bad("Your current password is wrong.");
    if (req.body.password === req.body.current) throw bad("Choose a password different from the old one.");
    const hash = await hashPassword(req.body.password);
    await db.tx(async (q) => {
      await q("UPDATE users SET password_hash=$1, must_change=FALSE WHERE id=$2", [hash, req.user.id]);
      // Anyone else signed in as this person is signed out.
      await q("DELETE FROM sessions WHERE user_id=$1 AND token_hash <> $2", [req.user.id, sha(sid(req))]);
      await audit(q, req.user, "password.changed", "user", req.user.id);
    });
    res.json({ ok: true });
  });

  /* Loads a whole school's accounts in three queries. */
  async function accounts(schoolId) {
    const students = await db.query("SELECT * FROM students WHERE school_id = $1 ORDER BY cls, name, id", [schoolId]);
    const group = (rows) => rows.reduce((m, r) => m.set(r.student_id, [...(m.get(r.student_id) || []), r]), new Map());
    const dues = group(await db.query("SELECT * FROM dues WHERE school_id = $1", [schoolId]));
    const pays = group(await db.query("SELECT * FROM payments WHERE school_id = $1", [schoolId]));
    return students.map((s) => {
      const { lines, ...totals } = settle(dues.get(s.id) || [], pays.get(s.id) || []);
      return { ...s, ...totals };
    });
  }

  api.get("/me", async (req, res) => {
    const school = await one(db.query, "SELECT name, slug, lang, phone, address, upi_id, academic_year, attendance_cutoff, grade_scale, result_rule, admission_prefix, admission_last + 1 AS admission_next, attendance_minimum, sibling_discount FROM schools WHERE id = $1", [req.user.school_id]);
    res.json({ user: req.user, can: { ...allowed(req.user.role), platform: isPlatformAdmin(env, req.user.email) && !req.user.support }, support: Boolean(req.user.support), school, whatsapp: (await outbox.auto(req.user.school_id)) ? "cloud" : "link", ask: Boolean(assistant), today: today() });
  });

  api.put("/school", can("setup"), async (req, res) => {
    const b = req.body;
    const upi = text(b.upi_id, "UPI ID", { required: false });
    if (upi && !/^[\w.-]+@[\w.-]+$/.test(upi)) throw bad("UPI ID looks like name@bank.");
    const cutoff = text(b.attendance_cutoff, "Attendance closing time", { required: false, max: 5 });
    if (cutoff && !/^([01]\d|2[0-3]):[0-5]\d$/.test(cutoff)) throw bad("Attendance closing time looks like 10:30.");
    const scale = text(b.grade_scale, "Grades", { required: false, max: 300 });
    if (scale) parseScale(scale);
    await db.query("UPDATE schools SET attendance_cutoff=$1, grade_scale=COALESCE(NULLIF($2,''), grade_scale) WHERE id=$3", [cutoff, scale, req.user.school_id]);
    await db.query("UPDATE schools SET name=$1, lang=$2, phone=$3, address=$4, upi_id=$5, academic_year=$6 WHERE id=$7", [
      text(b.name, "School name"), oneOf(b.lang, ["en", "hi"], "Language"), text(b.phone, "Phone", { required: false, max: 20 }),
      text(b.address, "Address", { required: false, max: 300 }), upi, text(b.academic_year, "Academic year", { required: false, max: 20 }), req.user.school_id]);
    // Sent only by the newer settings screen, so older callers change nothing here.
    if (b.admission_prefix !== undefined) {
      const prefix = text(b.admission_prefix, "Admission number prefix", { required: false, max: 20 });
      const next = b.admission_next === undefined || b.admission_next === "" ? null : whole(b.admission_next, "Next admission number", { min: 1, max: 9_999_999 });
      await db.query("UPDATE schools SET admission_prefix=$1, admission_last=COALESCE($2::int - 1, admission_last) WHERE id=$3", [prefix, next, req.user.school_id]);
    }
    if (b.sibling_discount !== undefined && b.sibling_discount !== "") {
      await db.query("UPDATE schools SET sibling_discount=$1 WHERE id=$2", [whole(b.sibling_discount, "Sibling discount %", { max: 100 }), req.user.school_id]);
    }
    if (b.attendance_minimum !== undefined && b.attendance_minimum !== "") {
      await db.query("UPDATE schools SET attendance_minimum=$1 WHERE id=$2", [whole(b.attendance_minimum, "Minimum attendance %", { max: 100 }), req.user.school_id]);
    }
    await audit(db.query, req.user, "school.updated", "school", req.user.school_id);
    res.json({ ok: true });
  });

  // Defined here, used at request time, once the helpers below exist.
  const channels = createChannels({ db, env, sender, fetcher, mailer });
  const usage = createUsage({ db, env });
  const outbox = createOutbox({ db, channels, usage, env, live });
  channels.routes(app, api, { outbox, link, usage });
  platformRoutes(api, { db, env, usage, watch, live, shared: sender.mode === "cloud", ask: Boolean(assistant), sessionOf: (req) => sha(sid(req)) });
  const runner = createRunner({ db, accounts, link, outbox, channels, live, save: (...a) => saveMessage(...a) });
  automationRoutes(app, api, { db, runner, outbox, env });
  peopleRoutes(api, { db, accounts });
  admissionRoutes(api, { db });
  attendanceRoutes(api, { db, after: (req) => { runner.forget(req.user.school_id); return runner.nudge(req); } });
  erpRoutes(api, { db, after: (req) => { runner.forget(req.user.school_id); return runner.nudge(req); } });
  feeRoutes(api, { db });
  noticeRoutes(api, { db, urgent: (req, id) => sendUrgent(req, id) });
  eventRoutes(api, { db });
  info.routes(api, { link, limit });
  fileRoutes(api, { db, env });
  certificateRoutes(api, { db, account });
  timetableRoutes(api, { db });
  syllabusRoutes(api, { db });
  staffworkRoutes(api, { db });
  expenseRoutes(api, { db });
  analyticsRoutes(api, { db, accounts, assistant });
  threadRoutes(api, { db });
  quizRoutes(api, { db });
  storeRoutes(api, { db });
  performanceRoutes(api, { db });
  seatingRoutes(api, { db });
  academicRoutes(api, { db });
  inviteRoutes(api, { db });
  todayRoutes(api, { db, accounts, before: runner.nudge, allowance: outbox.allowance });
  finalRoutes(api, { db });
  askRoutes(api, { db, accounts, assistant, limit });

  api.get("/students/:id", async (req, res) => {
    const a = await account(db.query, req.user.school_id, whole(req.params.id, "Student", { min: 1 }));
    const messages = await db.query("SELECT id, kind, body, status, created_at FROM messages WHERE student_id = $1 AND school_id = $2 ORDER BY id DESC LIMIT 20",
      [a.student.id, req.user.school_id]);
    const guardians = await db.query(`SELECT g.id, g.name, g.phone, l.relation, l.is_primary, l.verified_at, COALESCE(p.password_hash <> '', FALSE) AS signed_up FROM student_guardians l
      JOIN guardians g ON g.id = l.guardian_id LEFT JOIN parent_accounts p ON p.guardian_id = g.id WHERE l.student_id = $1 AND l.school_id = $2 ORDER BY l.is_primary DESC, g.id`, [a.student.id, req.user.school_id]);
    const documents = (await listFiles(db.query, req.user.school_id, "student", [a.student.id])).map(({ id, label, name, size, created_at }) => ({ id, label, name, size, created_at }));
    // Brothers and sisters: other students who share a guardian. The one who joined first pays in full; the others get the sibling discount.
    const siblings = await db.query(`SELECT DISTINCT s.id, s.name, s.cls, s.section FROM student_guardians mine JOIN student_guardians theirs ON theirs.guardian_id = mine.guardian_id AND theirs.school_id = mine.school_id
      JOIN students s ON s.id = theirs.student_id WHERE mine.student_id=$1 AND mine.school_id=$2 AND s.id <> $1 AND s.active ORDER BY s.id`, [a.student.id, req.user.school_id]);
    const route = a.student.route_id ? await one(db.query, "SELECT id, name, fee FROM routes WHERE id=$1", [a.student.route_id]) : null;
    res.json({ ...a, guardians, messages, documents, siblings, siblingDiscount: siblings.some((s) => s.id < a.student.id), route, statement: link(req, `/s/${a.student.share_token}`) });
  });

  /* ---------- messages ---------- */
  const saveMessage = (q, user, m) => one(q,
    `INSERT INTO messages (school_id, student_id, lead_id, kind, recipient, phone, body, status, approved_by, email, vars)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'ready',$8,$9,$10) RETURNING id, kind, phone, body`,
    [user.school_id, m.studentId ?? null, m.leadId ?? null, m.kind, m.recipient, m.phone || "", m.body, user.id, m.email || "", JSON.stringify(m.vars || {})]);

  /* Someone can be messaged if they have a phone number, or an email address once the school has email connected. */
  const reachable = async (schoolId) => { const mail = Boolean((await channels.forSchool(schoolId)).email); return (d) => Boolean(d.phone || (mail && d.email)); };

  async function drafts(req, kind, ids, noticeId) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 3000 || !ids.every(Number.isInteger)) throw bad("Choose who to message.");
    const school = await one(db.query, "SELECT name, lang FROM schools WHERE id=$1", [req.user.school_id]);
    if (kind === "enquiry") {
      const leads = await db.query("SELECT * FROM leads WHERE school_id=$1 AND id = ANY($2::int[])", [req.user.school_id, ids]);
      return leads.map((l) => { const v = { parent: l.parent, name: l.child, cls: l.cls, school: school.name };
        return { id: l.id, leadId: l.id, kind, recipient: l.parent, phone: l.phone, label: `${l.parent} (${l.child})`, body: compose(kind, school.lang, v), vars: variables(v) }; });
    }
    let chosen = (await accounts(req.user.school_id)).filter((s) => ids.includes(s.id) && s.active);
    let notice;
    if (kind === "notice" || kind === "urgent") {
      notice = (await current(db.query, req.user.school_id)).find((n) => n.id === noticeId);
      if (!notice) throw new ApiError(404, "Notice not found.");
      // One message to each phone number, even with brothers and sisters.
      const seen = new Set();
      chosen = chosen.filter((s) => reaches(notice.audience, s) && !(s.phone && seen.has(s.phone)) && seen.add(s.phone));
    } else if (kind === "reminder") chosen = chosen.filter((s) => s.overdue > 0);
    else if (kind === "absent") {
      const absent = new Set((await db.query("SELECT student_id FROM attendance WHERE school_id=$1 AND date=$2 AND status='absent'", [req.user.school_id, today()])).map((r) => r.student_id));
      chosen = chosen.filter((s) => absent.has(s.id));
    } else throw bad("Unknown message type.");
    return chosen.map((s) => { const v = { parent: s.parent, name: s.name, cls: s.cls, balance: s.overdue, due: kind === "absent" ? undefined : s.oldestDue, date: today(),
      school: school.name, title: notice?.title, text: notice?.body, link: link(req, `/s/${s.share_token}`) };
      return { id: s.id, studentId: s.id, kind, recipient: s.parent, phone: s.phone, email: s.email, label: `${s.parent} (${s.name})`, body: compose(kind, school.lang, { ...v, due: s.oldestDue }), vars: variables(v) }; });
  }

  /* An urgent notice is written to every parent it reaches at once: no second approval, and it is not held back at night. */
  async function sendUrgent(req, noticeId) {
    const ids = (await db.query("SELECT id FROM students WHERE school_id=$1 AND active", [req.user.school_id])).map((s) => s.id);
    if (!ids.length) return 0;
    const list = (await drafts(req, "urgent", ids, noticeId)).filter(await reachable(req.user.school_id));
    const saved = await db.tx(async (q) => {
      const out = [];
      for (const d of list) out.push(await saveMessage(q, req.user, d));
      await audit(q, req.user, "messages.approved", "message", null, { kind: "urgent", count: out.length });
      return out;
    });
    await outbox.push(saved);
    await outbox.drain({ schoolId: req.user.school_id });
    return saved.length;
  }

  api.post("/messages/preview", can("message"), async (req, res) => {
    const list = await drafts(req, req.body.kind, req.body.ids, req.body.notice_id);
    const can = await reachable(req.user.school_id);
    res.json({ drafts: list.filter(can).map(({ id, label, body }) => ({ id, label, body })), noPhone: list.filter((d) => !can(d)).map((d) => d.label) });
  });
  api.post("/messages/approve", can("message"), async (req, res) => {
    const list = (await drafts(req, req.body.kind, req.body.ids, req.body.notice_id)).filter(await reachable(req.user.school_id));
    const saved = await db.tx(async (q) => {
      const out = [];
      for (const d of list) out.push(await saveMessage(q, req.user, d));
      if (req.body.kind === "reminder") await notify(q, req.user.school_id, list.map((d) => d.studentId), "reminder", "A fee reminder from the school");
      await audit(q, req.user, "messages.approved", "message", null, { kind: req.body.kind, count: out.length });
      return out;
    });
    await outbox.push(saved);
    await outbox.drain({ schoolId: req.user.school_id });
    res.json({ queued: saved.length, mode: (await outbox.auto(req.user.school_id)) ? "cloud" : "link" });
  });
  api.get("/messages", can("message"), async (req, res) => {
    // Opening the list also moves the queue along a little.
    await outbox.drain({ schoolId: req.user.school_id, budget: 2500 });
    res.json(await db.query(`SELECT m.id, m.kind, m.recipient, m.phone, m.email, m.channel, m.body, m.status, m.error, m.created_at, m.attempts, m.sent_at, m.delivered_at, m.read_at FROM messages m
      WHERE m.school_id=$1 AND ${NOT_CANCELLED} ORDER BY (m.status='sent'), m.id DESC LIMIT 300`, [req.user.school_id]));
  });
  // Staff may mark only the receipts they hand out themselves.
  api.post("/messages/:id/sent", async (req, res) => {
    await db.query("UPDATE messages SET status='sent', sent_at=now(), error=NULL WHERE id=$1 AND school_id=$2 AND ($3 OR kind='receipt')",
      [whole(req.params.id, "Message", { min: 1 }), req.user.school_id, allowed(req.user.role).message]);
    res.json({ ok: true });
  });
  outbox.routes(app, api);

  /* ---------- payments ---------- */
  api.post("/students/:id/payments", async (req, res) => {
    const b = req.body;
    const studentId = whole(req.params.id, "Student", { min: 1 });
    const amount = whole(b.amount, "Amount", { min: 1 });
    const mode = oneOf(b.mode, MODES, "Mode");
    const paidOn = b.date ? date(b.date, "Date") : today();
    if (paidOn > today()) throw bad("Payment date cannot be in the future.");
    const ref = text(b.ref, "Reference", { required: false, max: 60 });
    const canReach = await reachable(req.user.school_id);
    const result = await db.tx(async (q) => {
      // Locks the school row, so two people cannot take the same receipt number or overpay.
      const school = await one(q, "UPDATE schools SET receipt_last = receipt_last + 1 WHERE id=$1 RETURNING receipt_last, name, lang", [req.user.school_id]);
      // The same UPI, cheque or bank reference cannot be posted twice.
      if (ref && mode !== "Cash") {
        const seen = await one(q, "SELECT receipt_no FROM payments WHERE school_id=$1 AND mode=$2 AND lower(ref)=lower($3) AND cancelled_reason IS NULL", [req.user.school_id, mode, ref]);
        if (seen) throw new ApiError(409, `This reference is already on receipt #${seen.receipt_no}.`);
      }
      const before = await account(q, req.user.school_id, studentId);
      if (amount > before.balance) throw bad(`The balance is only ₹${before.balance}.`);
      const p = await one(q, `INSERT INTO payments (school_id, student_id, receipt_no, amount, mode, ref, date, recorded_by)
                              VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, receipt_no`,
        [req.user.school_id, studentId, school.receipt_last, amount, mode, ref, paidOn, req.user.id]);
      const s = before.student;
      await audit(q, req.user, "payment.recorded", "student", studentId, { receipt: p.receipt_no, amount, mode });
      await notify(q, req.user.school_id, [studentId], "receipt", `Receipt #${p.receipt_no}: ₹${amount} received`);
      // A receipt confirms money the school has just taken, so it needs no separate approval.
      const v = { parent: s.parent, name: s.name, cls: s.cls, amount, mode, no: p.receipt_no, balance: before.balance - amount, date: paidOn, school: school.name, link: link(req, `/s/${s.share_token}`) };
      const message = canReach(s) ? await saveMessage(q, req.user, { studentId, kind: "receipt", recipient: s.parent, phone: s.phone, email: s.email, body: compose("receipt", school.lang, v), vars: variables(v) }) : null;
      return { paymentId: p.id, receiptNo: p.receipt_no, message };
    });
    if (result.message) { await outbox.push([result.message]); await outbox.drain({ schoolId: req.user.school_id }); }
    const status = result.message && (await one(db.query, "SELECT status FROM messages WHERE id=$1", [result.message.id])).status;
    res.json({ paymentId: result.paymentId, receiptNo: result.receiptNo, message: result.message && { ...result.message, status } });
  });
  /* A bounced cheque or a mistake: the receipt stays on record but no longer counts. */
  api.post("/payments/:id/cancel", can("fees"), async (req, res) => {
    const rows = await db.query("UPDATE payments SET cancelled_reason=$1 WHERE id=$2 AND school_id=$3 AND cancelled_reason IS NULL RETURNING id",
      [text(req.body.reason, "Reason", { max: 200 }), whole(req.params.id, "Payment", { min: 1 }), req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "Payment not found.");
    await audit(db.query, req.user, "payment.cancelled", "payment", rows[0].id, { reason: req.body.reason });
    res.json({ ok: true });
  });

  /* ---------- dashboard ---------- */
  api.get("/dashboard", async (req, res) => {
    const sid_ = req.user.school_id;
    const all = await accounts(sid_);
    const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
    const classes = [...new Set(all.map((s) => s.cls))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((cls) => {
      const g = all.filter((s) => s.cls === cls);
      return { cls, students: g.length, billed: sum(g, (s) => s.billed), paid: sum(g, (s) => s.paid), balance: sum(g, (s) => s.balance) };
    });
    const collected = await db.query("SELECT mode, sum(amount)::int AS total FROM payments WHERE school_id=$1 AND date=$2 AND cancelled_reason IS NULL GROUP BY mode", [sid_, today()]);
    const fresh = await one(db.query, "SELECT count(*)::int AS n FROM leads WHERE school_id=$1 AND status='new'", [sid_]);
    const marks = await db.query("SELECT status, count(*)::int AS n FROM attendance WHERE school_id=$1 AND date=$2 GROUP BY status", [sid_, today()]);
    const pipeline = await db.query("SELECT status, count(*)::int AS n FROM leads WHERE school_id=$1 AND status NOT IN ('admitted','lost') GROUP BY status", [sid_]);
    const due = await one(db.query, "SELECT count(*)::int AS n FROM leads WHERE school_id=$1 AND follow_up <> '' AND follow_up <= $2 AND status NOT IN ('admitted','lost')", [sid_, today()]);
    const leave = await one(db.query, "SELECT count(*)::int AS n FROM leave_requests WHERE school_id=$1 AND status='pending'", [sid_]);
    const recent = allowed(req.user.role).audit ? await db.query(`SELECT a.id, a.action, a.created_at, CASE WHEN a.action LIKE 'support.%' THEN 'School247 support' ELSE COALESCE(u.name, 'A parent') END AS who FROM audit_events a
      LEFT JOIN users u ON u.id = a.user_id WHERE a.school_id=$1 ORDER BY a.id DESC LIMIT 8`, [sid_]) : [];
    res.json({
      students: all.filter((s) => s.active).length,
      billed: sum(all, (s) => s.billed), paid: sum(all, (s) => s.paid), balance: sum(all, (s) => s.balance), overdue: sum(all, (s) => s.overdue),
      ageing: Object.fromEntries(["notDue", "d30", "d60", "older"].map((k) => [k, sum(all, (s) => s.ageing[k])])),
      classes, todayByMode: collected, newLeads: fresh.n,
      attendance: Object.fromEntries(marks.map((m) => [m.status, m.n])), pipeline, followUps: due.n, pendingLeave: leave.n, recent,
    });
  });

  app.use("/api", api);
  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found." }));

  if (distDir && existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/.*/, (_req, res) => res.sendFile(join(distDir, "index.html")));
  }

  app.use((err, _req, res, _next) => {
    if (err instanceof ApiError) return res.status(err.status).json({ error: err.message });
    if (err.type === "entity.parse.failed" || err.type === "entity.too.large") return res.status(err.status).json({ error: "The request could not be read." });
    // Two people saving the same thing at the same moment: the second one is told, not shown a crash.
    if (err.code === "23505") return res.status(409).json({ error: "This was already saved. Refresh and check." });
    console.error(err);
    res.locals.failure = String(err.message || err).slice(0, 160); // kept for School247's Problems page
    res.status(500).json({ error: "Something went wrong." });
  });
  return app;
}
