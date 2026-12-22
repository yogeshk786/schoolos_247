import express from "express";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { ApiError, bad, text, whole, oneOf, date, phone, token, sha, today, isDate, hashPassword, checkPassword } from "./util.js";
import { compose } from "./templates.js";
import { settle } from "./ledger.js";

const MODES = ["Cash", "UPI", "Cheque"];
const STATUSES = ["new", "contacted", "visit", "admitted", "lost"];
const SESSION_DAYS = 14;

export function createApp({ db, sender = { mode: "link" }, env = process.env }) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", Number(env.TRUST_PROXY || 0));
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; frame-ancestors 'none'",
    });
    if (req.path.startsWith("/api")) res.set("Cache-Control", "no-store");
    // Requiring JSON means other websites cannot post here with a plain form.
    if (req.path.startsWith("/api") && req.method !== "GET" && !/^application\/json\b/.test(req.get("content-type") || "")) {
      return res.status(415).json({ error: "Send JSON." });
    }
    next();
  });
  app.use(express.json({ limit: "2mb" }));

  const hits = new Map();
  const limit = (name, max, minutes) => (req, res, next) => {
    const key = `${name}:${req.ip}`;
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.until < now) hits.set(key, { n: 1, until: now + minutes * 60000 });
    else if (++entry.n > max) return res.status(429).json({ error: "Too many tries. Please wait and try again." });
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
    await db.query(`INSERT INTO sessions VALUES ($1, $2, now() + interval '${SESSION_DAYS} days')`, [sha(sid), userId]);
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
    if (env.SIGNUP_CODE && b.code !== env.SIGNUP_CODE) throw new ApiError(403, "Wrong sign-up code.");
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

  app.post("/api/login", limit("login", 10, 15), async (req, res) => {
    const user = await one(db.query, "SELECT id, password_hash FROM users WHERE email = $1 AND active", [String(req.body.email || "").trim().toLowerCase()]);
    if (!user || !(await checkPassword(req.body.password, user.password_hash))) throw new ApiError(401, "Wrong email or password.");
    await startSession(req, res, user.id);
    res.json({ ok: true });
  });

  app.post("/api/logout", async (req, res) => {
    await db.query("DELETE FROM sessions WHERE token_hash = $1", [sha(sid(req))]);
    res.append("Set-Cookie", cookie(req, "", 0)).json({ ok: true });
  });

  /* ---------- public pages: enquiry form and a parent's fee statement ---------- */
  const schoolBySlug = async (slug) => {
    const s = await one(db.query, "SELECT id, name FROM schools WHERE slug = $1", [slug]);
    if (!s) throw new ApiError(404, "School not found.");
    return s;
  };
  app.get("/api/public/enquiry/:slug", async (req, res) => res.json({ school: (await schoolBySlug(req.params.slug)).name }));
  app.post("/api/public/enquiry/:slug", limit("enquiry", 8, 60), async (req, res) => {
    const s = await schoolBySlug(req.params.slug);
    const b = req.body;
    if (b.website) return res.json({ ok: true }); // hidden field that only bots fill in
    await db.query("INSERT INTO leads (school_id, child, cls, parent, phone, source, note, created) VALUES ($1,$2,$3,$4,$5,'Website form',$6,$7)", [
      s.id, text(b.child, "Child's name"), text(b.cls, "Class", { max: 12 }), text(b.parent, "Parent's name"),
      phone(b.phone, { required: true }), text(b.note, "Message", { required: false, max: 500 }), today()]);
    res.json({ ok: true });
  });

  async function account(q, schoolId, studentId) {
    const student = await one(q, "SELECT * FROM students WHERE id = $1 AND school_id = $2", [studentId, schoolId]);
    if (!student) throw new ApiError(404, "Student not found.");
    const dues = await q("SELECT * FROM dues WHERE student_id = $1 AND school_id = $2", [student.id, schoolId]);
    const payments = await q("SELECT * FROM payments WHERE student_id = $1 AND school_id = $2 ORDER BY receipt_no", [student.id, schoolId]);
    return { student, payments, ...settle(dues, payments) };
  }

  app.get("/api/public/statement/:token", limit("statement", 60, 15), async (req, res) => {
    const s = await one(db.query, "SELECT id, school_id FROM students WHERE share_token = $1", [req.params.token]);
    if (!s) throw new ApiError(404, "This link is not valid.");
    const school = await one(db.query, "SELECT name, address, phone, upi_id FROM schools WHERE id = $1", [s.school_id]);
    const a = await account(db.query, s.school_id, s.id);
    res.json({
      school, student: { name: a.student.name, cls: a.student.cls },
      lines: a.lines.map((l) => ({ title: l.title, net: l.net, open: l.open, due_date: l.due_date })),
      payments: a.payments.filter((p) => !p.cancelled_reason).map((p) => ({ receipt_no: p.receipt_no, amount: p.amount, mode: p.mode, date: p.date })),
      balance: a.balance,
    });
  });

  /* ---------- everything below needs a signed-in user ---------- */
  const api = express.Router();
  api.use(async (req, _res, next) => {
    req.user = await one(db.query,
      `SELECT u.id, u.name, u.email, u.role, u.school_id FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, [sha(sid(req))]);
    if (!req.user) throw new ApiError(401, "Please sign in.");
    next();
  });
  const owner = (req, _res, next) => next(req.user.role === "owner" ? undefined : new ApiError(403, "Only the owner can do this."));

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
    const school = await one(db.query, "SELECT name, slug, lang, phone, address, upi_id FROM schools WHERE id = $1", [req.user.school_id]);
    res.json({ user: req.user, school, whatsapp: sender.mode, today: today() });
  });

  api.put("/school", owner, async (req, res) => {
    const b = req.body;
    const upi = text(b.upi_id, "UPI ID", { required: false });
    if (upi && !/^[\w.-]+@[\w.-]+$/.test(upi)) throw bad("UPI ID looks like name@bank.");
    await db.query("UPDATE schools SET name=$1, lang=$2, phone=$3, address=$4, upi_id=$5 WHERE id=$6", [
      text(b.name, "School name"), oneOf(b.lang, ["en", "hi"], "Language"), text(b.phone, "Phone", { required: false, max: 20 }),
      text(b.address, "Address", { required: false, max: 300 }), upi, req.user.school_id]);
    res.json({ ok: true });
  });

  api.get("/users", owner, async (req, res) =>
    res.json(await db.query("SELECT id, name, email, role, active FROM users WHERE school_id = $1 ORDER BY id", [req.user.school_id])));
  api.post("/users", owner, async (req, res) => {
    const email = text(req.body.email, "Email").toLowerCase();
    if (await one(db.query, "SELECT 1 FROM users WHERE email = $1", [email])) throw new ApiError(409, "That email already has an account.");
    await db.query("INSERT INTO users (school_id, name, email, role, password_hash) VALUES ($1,$2,$3,'staff',$4)",
      [req.user.school_id, text(req.body.name, "Name"), email, await hashPassword(req.body.password)]);
    res.json({ ok: true });
  });
  api.post("/users/:id/disable", owner, async (req, res) => {
    const id = whole(req.params.id, "User", { min: 1 });
    await db.query("UPDATE users SET active = FALSE WHERE id = $1 AND school_id = $2 AND role = 'staff'", [id, req.user.school_id]);
    res.json({ ok: true });
  });

  /* ---------- students ---------- */
  function studentFields(b) {
    return [text(b.name, "Student name"), text(b.cls, "Class", { max: 12 }).replace(/^class\s*/i, ""), text(b.parent, "Parent name"),
      phone(b.phone), text(b.admission_no, "Admission number", { required: false, max: 30 }),
      whole(b.discount_percent || 0, "Discount %", { max: 100 })];
  }
  const insertStudent = async (q, schoolId, fields) =>
    (await one(q, `INSERT INTO students (school_id, name, cls, parent, phone, admission_no, discount_percent, share_token)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [schoolId, ...fields, token()])).id;

  api.get("/students", async (req, res) => res.json(await accounts(req.user.school_id)));
  api.get("/students/:id", async (req, res) => {
    const a = await account(db.query, req.user.school_id, whole(req.params.id, "Student", { min: 1 }));
    const messages = await db.query("SELECT id, kind, body, status, created_at FROM messages WHERE student_id = $1 AND school_id = $2 ORDER BY id DESC LIMIT 20",
      [a.student.id, req.user.school_id]);
    res.json({ ...a, messages, statement: link(req, `/s/${a.student.share_token}`) });
  });
  api.post("/students", async (req, res) => res.json({ id: await insertStudent(db.query, req.user.school_id, studentFields(req.body)) }));
  api.put("/students/:id", async (req, res) => {
    const rows = await db.query(
      `UPDATE students SET name=$1, cls=$2, parent=$3, phone=$4, admission_no=$5, discount_percent=$6, active=$7
       WHERE id=$8 AND school_id=$9 RETURNING id`,
      [...studentFields(req.body), req.body.active !== false, whole(req.params.id, "Student", { min: 1 }), req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "Student not found.");
    res.json({ ok: true });
  });

  /* Import adds students, and updates one already there with the same name, class and phone. All rows or none. */
  api.post("/students/import", owner, async (req, res) => {
    const rows = req.body.rows;
    if (!Array.isArray(rows) || !rows.length || rows.length > 3000) throw bad("Send between 1 and 3000 rows.");
    const problems = [];
    const parsed = rows.map((r, i) => {
      try {
        const opening = r.opening_due === undefined || r.opening_due === "" ? 0 : whole(r.opening_due, "Pending fee");
        const due = r.due_date ? date(r.due_date, "Due date") : today();
        return { fields: studentFields({ ...r, phone: r.phone, discount_percent: r.discount_percent }), opening, due };
      } catch (err) {
        problems.push(`Row ${i + 1}: ${err.message}`);
      }
    });
    if (problems.length) throw bad(problems.slice(0, 5).join(" ") + " Nothing was imported.");
    const sid_ = req.user.school_id;
    const result = await db.tx(async (q) => {
      let added = 0, updated = 0;
      for (const { fields, opening, due } of parsed) {
        const [name, cls, parent, tel, adm, discount] = fields;
        let id = (await one(q, "SELECT id FROM students WHERE school_id=$1 AND lower(name)=lower($2) AND cls=$3 AND phone=$4", [sid_, name, cls, tel]))?.id;
        if (id) {
          updated++;
          await q("UPDATE students SET parent=$1, admission_no=$2, discount_percent=$3 WHERE id=$4", [parent, adm, discount, id]);
        } else {
          added++;
          id = await insertStudent(q, sid_, fields);
        }
        if (opening > 0) {
          await q(`INSERT INTO dues (school_id, student_id, key, title, amount, due_date) VALUES ($1,$2,'opening','Pending from before',$3,$4)
                   ON CONFLICT (student_id, key) DO NOTHING`, [sid_, id, opening, due]);
        }
      }
      return { added, updated };
    });
    res.json(result);
  });

  /* ---------- fee structure and dues ---------- */
  api.get("/plans", async (req, res) => res.json(await db.query("SELECT * FROM fee_plans WHERE school_id=$1 ORDER BY cls, name", [req.user.school_id])));
  api.post("/plans", owner, async (req, res) => {
    const b = req.body;
    await db.query(`INSERT INTO fee_plans (school_id, cls, name, frequency, amount) VALUES ($1,$2,$3,$4,$5)
                    ON CONFLICT (school_id, cls, name) DO UPDATE SET frequency=excluded.frequency, amount=excluded.amount`,
      [req.user.school_id, text(b.cls, "Class", { max: 12 }), text(b.name, "Fee name"), oneOf(b.frequency, ["monthly", "quarterly", "annual"], "Frequency"),
        whole(b.amount, "Amount", { min: 1 })]);
    res.json({ ok: true });
  });
  api.delete("/plans/:id", owner, async (req, res) => {
    await db.query("DELETE FROM fee_plans WHERE id=$1 AND school_id=$2", [whole(req.params.id, "Fee", { min: 1 }), req.user.school_id]);
    res.json({ ok: true });
  });
  /* Bills one period of a fee to every active student in its class. Running it twice bills nobody twice. */
  api.post("/plans/:id/generate", owner, async (req, res) => {
    const plan = await one(db.query, "SELECT * FROM fee_plans WHERE id=$1 AND school_id=$2", [whole(req.params.id, "Fee", { min: 1 }), req.user.school_id]);
    if (!plan) throw new ApiError(404, "Fee not found.");
    const period = text(req.body.period, "Period", { max: 30 });
    const due = date(req.body.due_date, "Due date");
    const rows = await db.query(
      `INSERT INTO dues (school_id, student_id, plan_id, key, title, amount, discount, due_date)
       SELECT school_id, id, $1, $2, $3, $4::int, ($4::int * discount_percent) / 100, $5 FROM students WHERE school_id=$6 AND cls=$7 AND active
       ON CONFLICT (student_id, key) DO NOTHING RETURNING id`,
      [plan.id, `${plan.name.toLowerCase()}|${period.toLowerCase()}`, `${plan.name} · ${period}`, plan.amount, due, plan.school_id, plan.cls]);
    res.json({ billed: rows.length });
  });

  /* ---------- messages ---------- */
  async function deliver(message) {
    if (sender.mode !== "cloud") return;
    try {
      await sender.send(message);
      await db.query("UPDATE messages SET status='sent', error=NULL WHERE id=$1", [message.id]);
    } catch (err) {
      await db.query("UPDATE messages SET status='failed', error=$1 WHERE id=$2", [String(err.message).slice(0, 300), message.id]);
    }
  }
  const saveMessage = (q, user, m) => one(q,
    `INSERT INTO messages (school_id, student_id, lead_id, kind, recipient, phone, body, status, approved_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'ready',$8) RETURNING id, kind, phone, body`,
    [user.school_id, m.studentId ?? null, m.leadId ?? null, m.kind, m.recipient, m.phone, m.body, user.id]);

  async function drafts(req, kind, ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 3000 || !ids.every(Number.isInteger)) throw bad("Choose who to message.");
    const school = await one(db.query, "SELECT name, lang FROM schools WHERE id=$1", [req.user.school_id]);
    if (kind === "enquiry") {
      const leads = await db.query("SELECT * FROM leads WHERE school_id=$1 AND id = ANY($2::int[])", [req.user.school_id, ids]);
      return leads.map((l) => ({ id: l.id, leadId: l.id, kind, recipient: l.parent, phone: l.phone, label: `${l.parent} (${l.child})`,
        body: compose(kind, school.lang, { parent: l.parent, name: l.child, cls: l.cls, school: school.name }) }));
    }
    let chosen = (await accounts(req.user.school_id)).filter((s) => ids.includes(s.id) && s.active);
    if (kind === "reminder") chosen = chosen.filter((s) => s.overdue > 0);
    else if (kind === "absent") {
      const absent = new Set((await db.query("SELECT student_id FROM attendance WHERE school_id=$1 AND date=$2 AND NOT present", [req.user.school_id, today()])).map((r) => r.student_id));
      chosen = chosen.filter((s) => absent.has(s.id));
    } else throw bad("Unknown message type.");
    return chosen.map((s) => ({ id: s.id, studentId: s.id, kind, recipient: s.parent, phone: s.phone, label: `${s.parent} (${s.name})`,
      body: compose(kind, school.lang, { parent: s.parent, name: s.name, cls: s.cls, balance: s.overdue, due: s.oldestDue, date: today(),
        school: school.name, link: link(req, `/s/${s.share_token}`) }) }));
  }

  api.post("/messages/preview", owner, async (req, res) => {
    const list = await drafts(req, req.body.kind, req.body.ids);
    res.json({ drafts: list.filter((d) => d.phone).map(({ id, label, body }) => ({ id, label, body })), noPhone: list.filter((d) => !d.phone).map((d) => d.label) });
  });
  api.post("/messages/approve", owner, async (req, res) => {
    const list = (await drafts(req, req.body.kind, req.body.ids)).filter((d) => d.phone);
    const saved = await db.tx(async (q) => {
      const out = [];
      for (const d of list) out.push(await saveMessage(q, req.user, d));
      return out;
    });
    for (const m of saved) await deliver(m);
    res.json({ queued: saved.length, mode: sender.mode });
  });
  api.get("/messages", owner, async (req, res) =>
    res.json(await db.query("SELECT id, kind, recipient, phone, body, status, error, created_at FROM messages WHERE school_id=$1 ORDER BY (status='sent'), id DESC LIMIT 300", [req.user.school_id])));
  // Staff may mark only the receipts they hand out themselves.
  api.post("/messages/:id/sent", async (req, res) => {
    await db.query("UPDATE messages SET status='sent', error=NULL WHERE id=$1 AND school_id=$2 AND ($3 OR kind='receipt')",
      [whole(req.params.id, "Message", { min: 1 }), req.user.school_id, req.user.role === "owner"]);
    res.json({ ok: true });
  });
  api.post("/messages/:id/retry", owner, async (req, res) => {
    const m = await one(db.query, "SELECT id, kind, phone, body FROM messages WHERE id=$1 AND school_id=$2 AND status='failed'", [whole(req.params.id, "Message", { min: 1 }), req.user.school_id]);
    if (!m) throw new ApiError(404, "Nothing to retry.");
    await deliver(m);
    res.json({ ok: true });
  });

  /* ---------- payments ---------- */
  api.post("/students/:id/payments", async (req, res) => {
    const b = req.body;
    const studentId = whole(req.params.id, "Student", { min: 1 });
    const amount = whole(b.amount, "Amount", { min: 1 });
    const mode = oneOf(b.mode, MODES, "Mode");
    const paidOn = b.date ? date(b.date, "Date") : today();
    if (paidOn > today()) throw bad("Payment date cannot be in the future.");
    const ref = text(b.ref, "Reference", { required: false, max: 60 });
    const result = await db.tx(async (q) => {
      // Locks the school row, so two people cannot take the same receipt number or overpay.
      const school = await one(q, "UPDATE schools SET receipt_last = receipt_last + 1 WHERE id=$1 RETURNING receipt_last, name, lang", [req.user.school_id]);
      const before = await account(q, req.user.school_id, studentId);
      if (amount > before.balance) throw bad(`The balance is only ₹${before.balance}.`);
      const p = await one(q, `INSERT INTO payments (school_id, student_id, receipt_no, amount, mode, ref, date, recorded_by)
                              VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, receipt_no`,
        [req.user.school_id, studentId, school.receipt_last, amount, mode, ref, paidOn, req.user.id]);
      const s = before.student;
      // A receipt confirms money the school has just taken, so it needs no separate approval.
      const message = s.phone ? await saveMessage(q, req.user, { studentId, kind: "receipt", recipient: s.parent, phone: s.phone,
        body: compose("receipt", school.lang, { parent: s.parent, name: s.name, amount, mode, no: p.receipt_no, balance: before.balance - amount,
          school: school.name, link: link(req, `/s/${s.share_token}`) }) }) : null;
      return { paymentId: p.id, receiptNo: p.receipt_no, message };
    });
    if (result.message) await deliver(result.message);
    const status = result.message && (await one(db.query, "SELECT status FROM messages WHERE id=$1", [result.message.id])).status;
    res.json({ paymentId: result.paymentId, receiptNo: result.receiptNo, message: result.message && { ...result.message, status } });
  });
  /* A bounced cheque or a mistake: the receipt stays on record but no longer counts. */
  api.post("/payments/:id/cancel", owner, async (req, res) => {
    const rows = await db.query("UPDATE payments SET cancelled_reason=$1 WHERE id=$2 AND school_id=$3 AND cancelled_reason IS NULL RETURNING id",
      [text(req.body.reason, "Reason", { max: 200 }), whole(req.params.id, "Payment", { min: 1 }), req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "Payment not found.");
    res.json({ ok: true });
  });

  /* ---------- admissions ---------- */
  api.get("/leads", async (req, res) => res.json(await db.query("SELECT * FROM leads WHERE school_id=$1 ORDER BY id DESC", [req.user.school_id])));
  api.post("/leads", async (req, res) => {
    const b = req.body;
    await db.query("INSERT INTO leads (school_id, child, cls, parent, phone, source, note, created) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [
      req.user.school_id, text(b.child, "Child's name"), text(b.cls, "Class", { max: 12 }), text(b.parent, "Parent's name"), phone(b.phone),
      text(b.source, "Source", { max: 40 }), text(b.note, "Note", { required: false, max: 500 }), today()]);
    res.json({ ok: true });
  });
  api.put("/leads/:id", async (req, res) => {
    const id = whole(req.params.id, "Enquiry", { min: 1 });
    const status = oneOf(req.body.status, STATUSES, "Status");
    await db.tx(async (q) => {
      const lead = await one(q, "SELECT * FROM leads WHERE id=$1 AND school_id=$2 FOR UPDATE", [id, req.user.school_id]);
      if (!lead) throw new ApiError(404, "Enquiry not found.");
      if (lead.status === "admitted") throw new ApiError(409, "This child is already admitted.");
      await q("UPDATE leads SET status=$1, note=$2 WHERE id=$3", [status, req.body.note === undefined ? lead.note : text(req.body.note, "Note", { required: false, max: 500 }), id]);
      if (status === "admitted") await insertStudent(q, lead.school_id, [lead.child, lead.cls, lead.parent, lead.phone, "", 0]);
    });
    res.json({ ok: true });
  });

  /* ---------- attendance ---------- */
  api.get("/attendance", async (req, res) => {
    const on = isDate(req.query.date) ? req.query.date : today();
    res.json(await db.query("SELECT student_id, present FROM attendance WHERE school_id=$1 AND date=$2", [req.user.school_id, on]));
  });
  api.post("/attendance", async (req, res) => {
    const records = Object.entries(req.body.records || {});
    if (!records.length || records.length > 500 || records.some(([, v]) => typeof v !== "boolean")) throw bad("Mark the students first.");
    const ids = records.map(([id]) => whole(id, "Student", { min: 1 }));
    const mine = await db.query("SELECT id FROM students WHERE school_id=$1 AND id = ANY($2::int[])", [req.user.school_id, ids]);
    if (mine.length !== ids.length) throw new ApiError(404, "Student not found.");
    await db.tx(async (q) => {
      for (const [id, present] of records) {
        await q(`INSERT INTO attendance (school_id, student_id, date, present) VALUES ($1,$2,$3,$4)
                 ON CONFLICT (student_id, date) DO UPDATE SET present = excluded.present`, [req.user.school_id, Number(id), today(), present]);
      }
    });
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
    res.json({
      students: all.filter((s) => s.active).length,
      billed: sum(all, (s) => s.billed), paid: sum(all, (s) => s.paid), balance: sum(all, (s) => s.balance), overdue: sum(all, (s) => s.overdue),
      ageing: Object.fromEntries(["notDue", "d30", "d60", "older"].map((k) => [k, sum(all, (s) => s.ageing[k])])),
      classes, todayByMode: collected, newLeads: fresh.n,
    });
  });

  app.use("/api", api);
  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found." }));

  const dist = fileURLToPath(new URL("../web/dist", import.meta.url));
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/.*/, (_req, res) => res.sendFile(join(dist, "index.html")));
  }

  app.use((err, _req, res, _next) => {
    if (err instanceof ApiError) return res.status(err.status).json({ error: err.message });
    if (err.type === "entity.parse.failed" || err.type === "entity.too.large") return res.status(err.status).json({ error: "The request could not be read." });
    console.error(err);
    res.status(500).json({ error: "Something went wrong." });
  });
  return app;
}
