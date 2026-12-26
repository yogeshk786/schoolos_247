/* Daily attendance with corrections, and leave requests. */
import { ApiError, bad, text, whole, oneOf, date, isDate, today, daysBetween } from "./util.js";
import { can, teaches, audit } from "./access.js";
import { notify } from "./notify.js";

export const MARKS = ["present", "absent", "late", "excused"];
const DECISIONS = ["approved", "rejected", "clarify"];

const one = async (q, sql, params) => (await q(sql, params))[0];
const clock = () => new Intl.DateTimeFormat("en-GB", { timeZone: process.env.SCHOOL_TZ || "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());

export function attendanceRoutes(api, { db, after }) {
  /* Marks for one day, plus who has approved leave that day. Teachers get their own classes. */
  api.get("/attendance", async (req, res) => {
    const on = isDate(req.query.date) ? req.query.date : today();
    let marks = await db.query(`SELECT a.student_id, a.present, a.status, a.reason, s.cls, s.section FROM attendance a
      JOIN students s ON s.id = a.student_id WHERE a.school_id=$1 AND a.date=$2`, [req.user.school_id, on]);
    let leave = await db.query(`SELECT r.student_id, s.cls, s.section FROM leave_requests r JOIN students s ON s.id = r.student_id
      WHERE r.school_id=$1 AND r.status='approved' AND $2 BETWEEN r.from_date AND r.to_date`, [req.user.school_id, on]);
    if (req.user.role === "teacher") {
      const mine = await teaches(db.query, req.user);
      marks = marks.filter(mine);
      leave = leave.filter(mine);
    }
    if (req.query.view === "full") {
      return res.json({ marks: marks.map(({ student_id, status, reason }) => ({ student_id, status, reason })), onLeave: leave.map((l) => l.student_id) });
    }
    res.json(marks.map(({ student_id, present }) => ({ student_id, present })));
  });

  /*
   * A record is a status, or true/false for present/absent. Sending the same marks again changes nothing.
   * Changing a saved mark is a correction and needs a reason. Teachers may only work on today, before the cut-off.
   */
  api.post("/attendance", async (req, res) => {
    const records = Object.entries(req.body.records || {}).map(([id, v]) => [whole(id, "Student", { min: 1 }), v === true ? "present" : v === false ? "absent" : v]);
    if (!records.length || records.length > 500 || records.some(([, v]) => !MARKS.includes(v))) throw bad("Mark the students first.");
    const on = req.body.date ? date(req.body.date, "Date") : today();
    if (on > today()) throw bad("Attendance cannot be marked for a future date.");
    const reason = text(req.body.reason, "Reason", { required: false, max: 200 });
    const teacher = req.user.role === "teacher";
    if (teacher) {
      if (on !== today()) throw new ApiError(403, "Ask the office to change an earlier day.");
      const { attendance_cutoff: cutoff } = await one(db.query, "SELECT attendance_cutoff FROM schools WHERE id=$1", [req.user.school_id]);
      if (cutoff && clock() > cutoff) throw new ApiError(403, `Attendance closed at ${cutoff}. Ask the office to record it.`);
    }
    let mine = await db.query("SELECT id, cls, section FROM students WHERE school_id=$1 AND id = ANY($2::int[])", [req.user.school_id, records.map(([id]) => id)]);
    if (teacher) mine = mine.filter(await teaches(db.query, req.user));
    if (mine.length !== records.length) throw new ApiError(404, "Student not found.");

    const result = await db.tx(async (q) => {
      // Locks the school row so two submissions of the same class cannot interleave.
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [req.user.school_id]);
      const saved = new Map((await q("SELECT student_id, status FROM attendance WHERE school_id=$1 AND date=$2", [req.user.school_id, on])).map((r) => [r.student_id, r.status]));
      const added = records.filter(([id]) => !saved.has(id));
      const corrected = records.filter(([id, v]) => saved.has(id) && saved.get(id) !== v);
      if (corrected.length && !reason) throw new ApiError(409, "Attendance is already saved. Give a reason for the change.");
      for (const [id, status] of [...added, ...corrected]) {
        await q(`INSERT INTO attendance (school_id, student_id, date, present, status, reason, marked_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
                 ON CONFLICT (student_id, date) DO UPDATE SET present=excluded.present, status=excluded.status, reason=excluded.reason, marked_by=excluded.marked_by`,
          [req.user.school_id, id, on, status === "present" || status === "late", status, saved.has(id) ? reason : "", req.user.id]);
      }
      if (added.length) await audit(q, req.user, "attendance.saved", "attendance", null, { date: on, marked: added.length, absent: added.filter(([, v]) => v === "absent").map(([id]) => id) });
      for (const [id, status] of corrected) await audit(q, req.user, "attendance.corrected", "student", id, { date: on, status: [saved.get(id), status], reason });
      const absent = [...added, ...corrected].filter(([, v]) => v === "absent").map(([id]) => id);
      await notify(q, req.user.school_id, absent, "absent", `Marked absent on ${on}`);
      return { added: added.length, corrected: corrected.length };
    });
    await after?.(req);
    res.json({ ok: true, ...result });
  });

  api.get("/students/:id/attendance", async (req, res) => {
    const rows = await db.query("SELECT date, status, reason FROM attendance WHERE school_id=$1 AND student_id=$2 ORDER BY date DESC LIMIT 120",
      [req.user.school_id, whole(req.params.id, "Student", { min: 1 })]);
    const count = Object.fromEntries(MARKS.map((m) => [m, rows.filter((r) => r.status === m).length]));
    res.json({ days: rows, count });
  });

  /* ---------- leave: the office records what a parent asks for ---------- */
  api.get("/leave", async (req, res) => res.json(await db.query(
    `SELECT r.id, r.student_id, s.name, s.cls, s.section, r.from_date, r.to_date, r.reason, r.status, r.decision_note, u.name AS decided_by, r.guardian_id IS NOT NULL AS by_parent
     FROM leave_requests r JOIN students s ON s.id = r.student_id LEFT JOIN users u ON u.id = r.decided_by
     WHERE r.school_id=$1 ORDER BY (r.status NOT IN ('pending','clarify')), r.from_date DESC, r.id DESC LIMIT 200`, [req.user.school_id])));

  api.post("/leave", async (req, res) => {
    const studentId = whole(req.body.student_id, "Student", { min: 1 });
    const from = date(req.body.from_date, "From date");
    const to = date(req.body.to_date || req.body.from_date, "To date");
    if (to < from || daysBetween(from, to) > 90) throw bad("Leave must be from 1 to 91 days.");
    const reason = text(req.body.reason, "Reason", { max: 300 });
    await db.tx(async (q) => {
      if (!(await one(q, "SELECT 1 FROM students WHERE id=$1 AND school_id=$2", [studentId, req.user.school_id]))) throw new ApiError(404, "Student not found.");
      if (await one(q, "SELECT 1 FROM leave_requests WHERE student_id=$1 AND school_id=$2 AND status <> 'rejected' AND from_date <= $3 AND to_date >= $4", [studentId, req.user.school_id, to, from])) {
        throw new ApiError(409, "There is already leave for these dates.");
      }
      await q("INSERT INTO leave_requests (school_id, student_id, from_date, to_date, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6)",
        [req.user.school_id, studentId, from, to, reason, req.user.id]);
      await audit(q, req.user, "leave.requested", "student", studentId, { from, to });
    });
    res.json({ ok: true });
  });

  api.post("/leave/:id/decide", can("leave"), async (req, res) => {
    const id = whole(req.params.id, "Leave", { min: 1 });
    const status = oneOf(req.body.status, DECISIONS, "Decision");
    const note = text(req.body.note, "Note", { required: status === "clarify", max: 200 });
    await db.tx(async (q) => {
      const rows = await q(`UPDATE leave_requests SET status=$1, decision_note=$2, decided_by=$3, decided_at=now()
        WHERE id=$4 AND school_id=$5 AND status IN ('pending','clarify') RETURNING student_id`, [status, note, req.user.id, id, req.user.school_id]);
      if (!rows.length) throw new ApiError(404, "This request has already been decided.");
      await notify(q, req.user.school_id, [rows[0].student_id], "leave", { approved: "Leave approved", rejected: "Leave not approved", clarify: "The school asked for more details about a leave request" }[status]);
      await audit(q, req.user, "leave.decided", "student", rows[0].student_id, { status, note });
    });
    res.json({ ok: true });
  });
}
