/*
 * The parent's side. A parent signs up with a one-time code from the school, and sees only children whose
 * link to them the school has checked. Every request checks that link again.
 */
import { weekOf } from "./timetable.js";
import { coverage } from "./syllabus.js";
import { parentThreadRoutes } from "./threads.js";
import { parentQuizRoutes } from "./quizzes.js";
import { parentStoreRoutes } from "./store.js";
import { seatFinder } from "./seating.js";
import { randomInt } from "node:crypto";
import express from "express";
import { ApiError, bad, text, whole, date, phone, token, sha, today, daysBetween, hashPassword, checkPassword } from "./util.js";
import { can, audit } from "./access.js";
import { PAUSED } from "./platform.js";
import { readUpload, storeFile, filesBy, sendFile } from "./files.js";
import { current, reaches } from "./notices.js";
import { upcoming } from "./events.js";
import { resultFor } from "./academics.js";
import { yearOf } from "./final.js";

const SESSION_DAYS = 30;
const CODE_DAYS = 7;
// No letters or digits that are easily mistaken for each other.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

const one = async (q, sql, params) => (await q(sql, params))[0];

/* For staff: create or renew a guardian's code. Renewing also signs the parent out, so it doubles as a password reset. */
export function inviteRoutes(api, { db }) {
  api.post("/students/:id/guardians/:guardian/invite", can("invite"), async (req, res) => {
    const studentId = whole(req.params.id, "Student", { min: 1 });
    const guardianId = whole(req.params.guardian, "Guardian", { min: 1 });
    const code = newCode();
    const result = await db.tx(async (q) => {
      const g = await one(q, `SELECT g.name, g.phone, l.verified_at FROM student_guardians l JOIN guardians g ON g.id = l.guardian_id
        WHERE l.student_id=$1 AND l.guardian_id=$2 AND l.school_id=$3`, [studentId, guardianId, req.user.school_id]);
      if (!g) throw new ApiError(404, "Guardian not found.");
      if (!g.verified_at) throw bad("Mark this guardian as checked first.");
      if (!g.phone) throw bad("Add the guardian's phone number first.");
      await q(`INSERT INTO parent_accounts (guardian_id, school_id, code_hash, code_expires) VALUES ($1,$2,$3, now() + interval '${CODE_DAYS} days')
        ON CONFLICT (guardian_id) DO UPDATE SET code_hash=excluded.code_hash, code_expires=excluded.code_expires, code_tries=0, password_hash=''`,
        [guardianId, req.user.school_id, sha(code)]);
      await q("DELETE FROM parent_sessions WHERE guardian_id=$1", [guardianId]);
      await audit(q, req.user, "parent.invited", "student", studentId, { guardian: guardianId });
      return g;
    });
    res.json({ code, name: result.name, phone: result.phone, days: CODE_DAYS });
  });
  api.post("/students/:id/guardians/:guardian/revoke", can("invite"), async (req, res) => {
    const studentId = whole(req.params.id, "Student", { min: 1 });
    const guardianId = whole(req.params.guardian, "Guardian", { min: 1 });
    await db.tx(async (q) => {
      const rows = await q("UPDATE student_guardians SET verified_at=NULL, verified_by=NULL WHERE student_id=$1 AND guardian_id=$2 AND school_id=$3 RETURNING student_id",
        [studentId, guardianId, req.user.school_id]);
      if (!rows.length) throw new ApiError(404, "Guardian not found.");
      await audit(q, req.user, "parent.access_removed", "student", studentId, { guardian: guardianId });
    });
    res.json({ ok: true });
  });
}

export function parentRoutes({ db, limit, env, live, info }) {
  const router = express.Router();
  const cookie = (req, value, maxAge) =>
    `pid=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${req.secure || env.NODE_ENV === "production" ? "; Secure" : ""}`;
  const pid = (req) => /(?:^|;\s*)pid=([\w-]+)/.exec(req.get("cookie") || "")?.[1] || "";
  async function startSession(req, res, guardianId) {
    const id = token();
    await db.query("DELETE FROM parent_sessions WHERE expires_at < now()");
    await db.query(`INSERT INTO parent_sessions VALUES ($1, $2, now() + interval '${SESSION_DAYS} days')`, [sha(id), guardianId]);
    res.append("Set-Cookie", cookie(req, id, SESSION_DAYS * 86400));
  }
  /* The same phone number can be a parent at more than one school. */
  const accountsFor = (tel) => db.query(`SELECT p.guardian_id, p.password_hash, p.code_hash, p.code_tries, p.code_expires > now() AS code_live, sc.suspended_at IS NOT NULL AS paused
    FROM parent_accounts p JOIN guardians g ON g.id = p.guardian_id JOIN schools sc ON sc.id = g.school_id WHERE g.phone = $1`, [tel]);

  router.post("/activate", limit("activate", 10, 30, { failuresOnly: true }), async (req, res) => {
    const tel = phone(req.body.phone, { required: true });
    const code = String(req.body.code || "").replace(/\s/g, "").toUpperCase();
    const hash = await hashPassword(req.body.password);
    const accounts = await accountsFor(tel);
    const match = accounts.find((a) => a.code_hash && a.code_live && a.code_tries < 5 && a.code_hash === sha(code));
    if (!match) {
      // Five wrong tries end a code, whichever network the guesses come from.
      for (const a of accounts) await db.query("UPDATE parent_accounts SET code_tries = code_tries + 1 WHERE guardian_id=$1", [a.guardian_id]);
      throw new ApiError(403, "That phone number and code do not match, or the code has expired. Ask the school for a new one.");
    }
    if (match.paused) throw new ApiError(403, PAUSED);
    const used = await db.query("UPDATE parent_accounts SET password_hash=$1, code_hash='', code_expires=NULL WHERE guardian_id=$2 AND code_hash=$3 RETURNING guardian_id",
      [hash, match.guardian_id, match.code_hash]);
    if (!used.length) throw new ApiError(403, "This code has already been used.");
    await startSession(req, res, match.guardian_id);
    res.json({ ok: true });
  });

  router.post("/login", limit("parent-login", 10, 15, { failuresOnly: true }), async (req, res) => {
    const tel = phone(req.body.phone, { required: true });
    let paused = false;
    for (const a of await accountsFor(tel)) {
      if (a.password_hash && (await checkPassword(req.body.password, a.password_hash))) {
        if (a.paused) { paused = true; continue; }
        await startSession(req, res, a.guardian_id);
        return res.json({ ok: true });
      }
    }
    throw paused ? new ApiError(403, PAUSED) : new ApiError(401, "Wrong phone number or password.");
  });

  router.post("/logout", async (req, res) => {
    await db.query("DELETE FROM parent_sessions WHERE token_hash=$1", [sha(pid(req))]);
    res.append("Set-Cookie", cookie(req, "", 0)).json({ ok: true });
  });

  router.use(async (req, _res, next) => {
    const found = await one(db.query, `SELECT g.id, g.name, g.school_id, sc.suspended_at FROM parent_sessions s JOIN guardians g ON g.id = s.guardian_id
      JOIN schools sc ON sc.id = g.school_id WHERE s.token_hash=$1 AND s.expires_at > now()`, [sha(pid(req))]);
    if (!found) throw new ApiError(401, "Please sign in.");
    if (found.suspended_at) throw new ApiError(401, PAUSED);
    req.parent = { id: found.id, name: found.name, school_id: found.school_id };
    next();
  });
  router.use(live.parentAfter);
  router.get("/live", async (req, res) => res.json(live.answer((await live.row(req.parent.school_id)).parent_version)));
  parentThreadRoutes(router, { db, limit });

  const children = (p) => db.query(`SELECT s.id, s.name, s.cls, s.section, s.discount_percent, s.parent, s.admission_no, s.enrolment_no, s.photo_id FROM student_guardians l JOIN students s ON s.id = l.student_id
    WHERE l.guardian_id=$1 AND l.school_id=$2 AND l.verified_at IS NOT NULL ORDER BY s.name`, [p.id, p.school_id]);
  /* Guessing another student's number gets the same answer as a number that does not exist. */
  async function child(req) {
    const id = whole(req.params.id, "Student", { min: 1 });
    const found = (await children(req.parent)).find((c) => c.id === id);
    if (!found) throw new ApiError(404, "Not found.");
    return found;
  }

  router.get("/me", async (req, res) => {
    const school = await one(db.query, "SELECT name, address, phone, upi_id FROM schools WHERE id=$1", [req.parent.school_id]);
    const notifications = await db.query(`SELECT n.id, n.student_id, n.kind, n.title, n.created_at, n.read_at FROM notifications n
      JOIN student_guardians l ON l.student_id = n.student_id AND l.guardian_id = n.guardian_id AND l.verified_at IS NOT NULL
      WHERE n.guardian_id=$1 AND n.school_id=$2 ORDER BY n.id DESC LIMIT 30`, [req.parent.id, req.parent.school_id]);
    res.json({ name: req.parent.name, school, today: today(), children: (await children(req.parent)).map(({ id, name, cls, section, enrolment_no, photo_id }) => ({ id, name, cls, section, enrolment_no, photo_id })), notifications, assistant: await info.on(req.parent.school_id) });
  });
  router.post("/notifications/read", async (req, res) => {
    await db.query("UPDATE notifications SET read_at = now() WHERE guardian_id=$1 AND school_id=$2 AND read_at IS NULL", [req.parent.id, req.parent.school_id]);
    res.json({ ok: true });
  });

  /* Opening the Notices page marks what is on it as read, so the school can see who has not seen a notice. */
  router.post("/notices/read", async (req, res) => {
    const kids = await children(req.parent);
    const seen = (await current(db.query, req.parent.school_id)).filter((n) => kids.some((c) => reaches(n.audience, c)));
    for (const n of seen) await db.query("INSERT INTO notice_reads (notice_id, guardian_id, school_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [n.id, req.parent.id, req.parent.school_id]);
    res.json({ ok: true, read: seen.length });
  });

  /* A parent may open a file only if it belongs to homework or a notice for their child's class, or to their own child's leave request. */
  router.get("/files/:id", async (req, res) => {
    const id = whole(req.params.id, "File", { min: 1 });
    const sid = req.parent.school_id;
    const f = await one(db.query, "SELECT kind, ref_id FROM files WHERE id=$1 AND school_id=$2", [id, sid]);
    const kids = await children(req.parent);
    let ok = false;
    if (f?.kind === "homework") {
      const h = await one(db.query, "SELECT cls, section FROM homework WHERE id=$1 AND school_id=$2 AND NOT withdrawn", [f.ref_id, sid]);
      ok = Boolean(h) && kids.some((c) => c.cls === h.cls && (!h.section || h.section === c.section));
    } else if (f?.kind === "notice") {
      const n = (await current(db.query, sid)).find((x) => x.id === f.ref_id);
      ok = Boolean(n) && kids.some((c) => reaches(n.audience, c));
    } else if (f?.kind === "leave") {
      const l = await one(db.query, "SELECT student_id FROM leave_requests WHERE id=$1 AND school_id=$2", [f.ref_id, sid]);
      ok = Boolean(l) && kids.some((c) => c.id === l.student_id);
    } else if (f?.kind === "photo") ok = kids.some((c) => c.id === f.ref_id);
    if (!ok) throw new ApiError(404, "Not found.");
    await sendFile(res, db.query, id, sid, { keep: f.kind === "photo" });
  });

  router.get("/children/:id", async (req, res) => {
    const c = await child(req);
    const sid = req.parent.school_id;
    const days = await db.query("SELECT date, status FROM attendance WHERE student_id=$1 AND school_id=$2 ORDER BY date DESC LIMIT 90", [c.id, sid]);
    const homework = await db.query(`SELECT id, subject, title, details, due_date FROM homework WHERE school_id=$1 AND cls=$2 AND (section='' OR section=$3)
      AND NOT withdrawn ORDER BY due_date DESC, id DESC LIMIT 30`, [sid, c.cls, c.section]);
    // Only exams that have been published, and only this child's marks.
    const exams = await db.query(`SELECT DISTINCT e.id, e.name, e.date FROM exams e JOIN marks m ON m.exam_id = e.id
      WHERE e.school_id=$1 AND m.student_id=$2 AND e.published_at IS NOT NULL ORDER BY e.date DESC`, [sid, c.id]);
    const results = [];
    for (const e of exams) {
      // The same attendance line as the school's printed report card: from April to the exam.
      const since = `${yearOf(e.date)}-04-01`;
      const a = await one(db.query, "SELECT count(*)::int AS days, count(*) FILTER (WHERE present)::int AS present FROM attendance WHERE school_id=$1 AND student_id=$2 AND date >= $3 AND date <= $4", [sid, c.id, since, e.date]);
      results.push({ name: e.name, date: e.date, since, attendance: a.days ? a : null, ...(await resultFor(db.query, sid, e.id, c.id)) });
    }
    const fees = await req.app.locals.account(db.query, sid, c.id);
    const notices = (await current(db.query, sid)).filter((n) => reaches(n.audience, c));
    const opened = new Set((await db.query("SELECT notice_id FROM notice_reads WHERE guardian_id=$1 AND school_id=$2", [req.parent.id, sid])).map((r) => r.notice_id));
    const leave = await db.query("SELECT id, from_date, to_date, reason, status, decision_note FROM leave_requests WHERE student_id=$1 AND school_id=$2 ORDER BY id DESC LIMIT 20", [c.id, sid]);
    const [homeworkFiles, noticeFiles, leaveFiles] = [await filesBy(db.query, sid, "homework", homework.map((h) => h.id)), await filesBy(db.query, sid, "notice", notices.map((n) => n.id)), await filesBy(db.query, sid, "leave", leave.map((l) => l.id))];
    // Papers still to come, for this child's class.
    const papers = await db.query(`SELECT e.id, e.name, s.subject, s.paper_date, s.start_time, s.end_time FROM exams e JOIN exam_subjects s ON s.exam_id = e.id
      WHERE e.school_id=$1 AND e.cls=$2 AND (e.section='' OR e.section=$3) AND s.paper_date >= $4 ORDER BY s.paper_date, s.start_time, s.subject`, [sid, c.cls, c.section, today()]);
    const seat = await seatFinder(db.query, sid, [...new Set(papers.map((p) => p.id))]);
    const datesheet = [...new Set(papers.map((p) => p.id))].map((id) => ({ seat: seat(id, c.id), name: papers.find((p) => p.id === id).name,
      papers: papers.filter((p) => p.id === id).map(({ subject, paper_date, start_time, end_time }) => ({ subject, paper_date, start_time, end_time })) }));
    res.json({
      attendance: days, homework: homework.map((h) => ({ ...h, files: homeworkFiles(h.id) })), results, datesheet, student: { parent: c.parent, admission_no: c.admission_no, enrolment_no: c.enrolment_no },
      fees: {
        balance: fees.balance, charged: fees.charged,
        lines: fees.lines.map((l) => ({ title: l.title, net: l.net, open: l.open, due_date: l.due_date })),
        payments: fees.payments.filter((p) => !p.cancelled_reason).map((p) => ({ receipt_no: p.receipt_no, amount: p.amount, mode: p.mode, date: p.date })),
      },
      notices: notices.map(({ id, title, body, urgent }) => ({ id, title, body, urgent, read: opened.has(id), files: noticeFiles(id) })),
      leave: leave.map((l) => ({ ...l, files: leaveFiles(l.id) })),
      events: (await upcoming(db.query, sid)).filter((e) => reaches(e.audience, c)),
      timetable: await weekOf(db.query, req.parent.school_id, c.cls, c.section),
      syllabus: await coverage(db.query, req.parent.school_id, c.cls, c.section),
    });
  });

  /* The exams and events assistant. It is told the child's class and nothing else about the child. */
  router.post("/children/:id/info", limit("info", 60, 10), async (req, res) => {
    const c = await child(req);
    if (!(await info.on(req.parent.school_id))) throw new ApiError(403, "The school has not switched the assistant on.");
    res.json(await info.ask({ schoolId: req.parent.school_id, who: req.parent.id, classes: [c], cls: c.cls + (c.section ? `-${c.section}` : ""), body: req.body }));
  });

  router.post("/children/:id/leave", limit("leave", 20, 60), async (req, res) => {
    const c = await child(req);
    const from = date(req.body.from_date, "From date");
    const to = date(req.body.to_date || req.body.from_date, "To date");
    if (from < today()) throw bad("Leave cannot start in the past.");
    if (to < from || daysBetween(from, to) > 90) throw bad("Leave must be from 1 to 91 days.");
    const reason = text(req.body.reason, "Reason", { max: 300 });
    const file = req.body.file ? readUpload(req.body.file) : null; // a medical note or letter, if the parent attached one
    await db.tx(async (q) => {
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [req.parent.school_id]);
      if (await one(q, "SELECT 1 FROM leave_requests WHERE student_id=$1 AND status <> 'rejected' AND from_date <= $2 AND to_date >= $3", [c.id, to, from])) {
        throw new ApiError(409, "There is already leave for these dates.");
      }
      const made = await q("INSERT INTO leave_requests (school_id, student_id, from_date, to_date, reason, guardian_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
        [req.parent.school_id, c.id, from, to, reason, req.parent.id]);
      if (file) await storeFile(q, { env, schoolId: req.parent.school_id, kind: "leave", refId: made[0].id, label: "From the parent", file, guardianId: req.parent.id });
      await q("INSERT INTO audit_events (school_id, guardian_id, action, entity, entity_id, detail) VALUES ($1,$2,'leave.requested','student',$3,$4)",
        [req.parent.school_id, req.parent.id, c.id, JSON.stringify({ from, to })]);
    });
    res.json({ ok: true });
  });

  parentQuizRoutes(router, { db, limit, childOf: child });
  parentStoreRoutes(router, { db, limit, childOf: child });
  router.use((_req, res) => res.status(404).json({ error: "Not found." }));
  return router;
}
