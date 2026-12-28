/* Staff at work: who came in each day, leave they ask for, and the month's salary.
   The owner and principal mark attendance and answer leave. Only the owner sees or sets salaries. */
import { ApiError, bad, text, whole, date, today, oneOf, daysBetween } from "./util.js";
import { can, audit } from "./access.js";

const one = async (q, sql, params) => (await q(sql, params))[0];
const STATUS = ["present", "absent", "half", "leave"];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthOf = (value) => {
  const m = String(value || today().slice(0, 7));
  if (!MONTH.test(m)) throw bad("The month looks like 2027-01.");
  return m;
};
const daysIn = (m) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).getUTCDate();
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
const people = (q, schoolId) => q("SELECT id, name, role, salary FROM users WHERE school_id=$1 AND active ORDER BY name, id", [schoolId]);

/* One person's month: days marked, and how many of them are unpaid (an absence is one day, a half day is half). */
async function monthFor(q, schoolId, m, userId) {
  const rows = await q(`SELECT user_id, status, count(*)::int AS n FROM staff_attendance WHERE school_id=$1 AND date LIKE $2 ${userId ? "AND user_id=$3" : ""} GROUP BY user_id, status`,
    userId ? [schoolId, `${m}-%`, userId] : [schoolId, `${m}-%`]);
  const by = new Map();
  for (const r of rows) by.set(r.user_id, { ...(by.get(r.user_id) || { present: 0, absent: 0, half: 0, leave: 0 }), [r.status]: r.n });
  return (id) => {
    const c = by.get(id) || { present: 0, absent: 0, half: 0, leave: 0 };
    return { ...c, marked: c.present + c.absent + c.half + c.leave, unpaid: c.absent + c.half / 2 };
  };
}
/* What is owed for a month: the salary, less a day's pay for each unpaid day. */
const owed = (salary, m, unpaid) => Math.min(salary, Math.round((salary / daysIn(m)) * unpaid));

export function staffworkRoutes(api, { db }) {
  /* ---------- attendance ---------- */
  api.get("/staff/attendance", can("team"), async (req, res) => {
    const on = req.query.date ? date(req.query.date, "Date") : today();
    const marks = await db.query("SELECT user_id, status FROM staff_attendance WHERE school_id=$1 AND date=$2", [req.user.school_id, on]);
    const away = await db.query("SELECT user_id FROM staff_leave WHERE school_id=$1 AND status='approved' AND from_date <= $2 AND to_date >= $2", [req.user.school_id, on]);
    res.json({
      date: on, today: today(),
      staff: (await people(db.query, req.user.school_id)).map(({ id, name, role }) => ({ id, name, role, status: marks.find((m) => m.user_id === id)?.status || null, onLeave: away.some((a) => a.user_id === id) })),
    });
  });
  /* records: { userId: status }. Saving again for the same day changes the marks. */
  api.post("/staff/attendance", can("team"), async (req, res) => {
    const on = req.body.date ? date(req.body.date, "Date") : today();
    if (on > today()) throw bad("Attendance cannot be marked for a day that has not come yet.");
    const entries = Object.entries(req.body.records || {});
    if (!entries.length) throw bad("Mark at least one person.");
    const known = new Set((await people(db.query, req.user.school_id)).map((p) => p.id));
    await db.tx(async (q) => {
      for (const [id, status] of entries) {
        const user = whole(id, "Staff member", { min: 1 });
        if (!known.has(user)) throw new ApiError(404, "One of these people is not in this school.");
        await q(`INSERT INTO staff_attendance (school_id, user_id, date, status) VALUES ($1,$2,$3,$4)
          ON CONFLICT (user_id, date) DO UPDATE SET status=excluded.status`, [req.user.school_id, user, on, oneOf(status, STATUS, "Status")]);
      }
      await audit(q, req.user, "staff.attendance_saved", "school", req.user.school_id, { date: on, people: entries.length });
    });
    res.json({ ok: true });
  });
  api.get("/staff/attendance/month", can("team"), async (req, res) => {
    const m = monthOf(req.query.month);
    const count = await monthFor(db.query, req.user.school_id, m);
    res.json({ month: m, staff: (await people(db.query, req.user.school_id)).map(({ id, name, role }) => ({ id, name, role, ...count(id) })) });
  });

  /* ---------- leave ---------- */
  api.get("/staff/leave", async (req, res) => {
    const all = can.is(req.user, "team");
    res.json(await db.query(`SELECT l.id, l.user_id, u.name, u.role, l.from_date, l.to_date, l.reason, l.status, l.note, l.created_at FROM staff_leave l JOIN users u ON u.id = l.user_id
      WHERE l.school_id=$1 ${all ? "" : "AND l.user_id=$2"} ORDER BY (l.status='pending') DESC, l.from_date DESC, l.id DESC LIMIT 200`, all ? [req.user.school_id] : [req.user.school_id, req.user.id]));
  });
  /* Anyone asks for their own leave. The owner or principal may write one down for somebody else. */
  api.post("/staff/leave", async (req, res) => {
    const from = date(req.body.from_date, "First day");
    const to = req.body.to_date ? date(req.body.to_date, "Last day") : from;
    if (to < from) throw bad("The last day is before the first day.");
    if (daysBetween(from, to) > 60) throw bad("Leave can be at most 60 days at a time.");
    const reason = text(req.body.reason, "Reason", { max: 300 });
    let userId = req.user.id;
    if (req.body.user_id && Number(req.body.user_id) !== req.user.id) {
      if (!can.is(req.user, "team")) throw new ApiError(403, "You can ask for your own leave only.");
      userId = whole(req.body.user_id, "Staff member", { min: 1 });
      if (!(await one(db.query, "SELECT 1 FROM users WHERE id=$1 AND school_id=$2 AND active", [userId, req.user.school_id]))) throw new ApiError(404, "That person is not in this school.");
    }
    if (await one(db.query, "SELECT 1 FROM staff_leave WHERE user_id=$1 AND status IN ('pending','approved') AND from_date <= $3 AND to_date >= $2", [userId, from, to])) throw new ApiError(409, "There is already a leave request for these days.");
    const { id } = await one(db.query, "INSERT INTO staff_leave (school_id, user_id, from_date, to_date, reason) VALUES ($1,$2,$3,$4,$5) RETURNING id", [req.user.school_id, userId, from, to, reason]);
    await audit(db.query, req.user, "staff.leave_requested", "staff_leave", id, { from, to });
    res.json({ ok: true, id });
  });
  const leaveOf = async (req) => {
    const found = await one(db.query, "SELECT id, user_id, from_date, to_date, status FROM staff_leave WHERE id=$1 AND school_id=$2", [whole(req.params.id, "Leave request", { min: 1 }), req.user.school_id]);
    if (!found) throw new ApiError(404, "That leave request was not found.");
    return found;
  };
  /* Approved leave is written into attendance for each of its days. Nobody answers their own request. */
  api.post("/staff/leave/:id/decide", can("team"), async (req, res) => {
    const l = await leaveOf(req);
    if (l.status !== "pending") throw new ApiError(409, "This request has already been answered.");
    if (l.user_id === req.user.id && req.user.role !== "owner") throw new ApiError(403, "Someone else has to answer your own request.");
    const status = oneOf(req.body.status, ["approved", "rejected"], "Decision");
    await db.tx(async (q) => {
      await q("UPDATE staff_leave SET status=$1, note=$2, decided_by=$3 WHERE id=$4", [status, text(req.body.note, "Note", { required: false, max: 200 }), req.user.id, l.id]);
      if (status === "approved") {
        for (let d = l.from_date; d <= l.to_date; d = addDays(d, 1)) {
          await q("INSERT INTO staff_attendance (school_id, user_id, date, status) VALUES ($1,$2,$3,'leave') ON CONFLICT (user_id, date) DO UPDATE SET status='leave'", [req.user.school_id, l.user_id, d]);
        }
      }
      await audit(q, req.user, "staff.leave_decided", "staff_leave", l.id, { status });
    });
    res.json({ ok: true });
  });
  api.post("/staff/leave/:id/cancel", async (req, res) => {
    const l = await leaveOf(req);
    if (l.user_id !== req.user.id) throw new ApiError(403, "You can cancel your own request only.");
    if (l.status !== "pending") throw new ApiError(409, "Only a request that is still waiting can be cancelled.");
    await db.query("UPDATE staff_leave SET status='cancelled' WHERE id=$1", [l.id]);
    res.json({ ok: true });
  });

  /* A person's own month: their attendance, their leave, and the salary slips already paid. */
  api.get("/staff/me", async (req, res) => {
    const m = monthOf(req.query.month);
    const count = await monthFor(db.query, req.user.school_id, m, req.user.id);
    res.json({
      month: m, attendance: count(req.user.id),
      days: await db.query("SELECT date, status FROM staff_attendance WHERE user_id=$1 AND date LIKE $2 ORDER BY date", [req.user.id, `${m}-%`]),
      slips: await db.query("SELECT id, month, salary, unpaid_days, deduction, bonus, net, note, paid_on, mode FROM payroll WHERE user_id=$1 AND paid_on <> '' ORDER BY month DESC LIMIT 24", [req.user.id]),
    });
  });

  /* ---------- salary and payroll: the owner only ---------- */
  api.put("/users/:id/salary", can("setup"), async (req, res) => {
    const id = whole(req.params.id, "Staff member", { min: 1 });
    const salary = whole(req.body.salary, "Monthly salary", { max: 10_000_000 });
    const rows = await db.query("UPDATE users SET salary=$1 WHERE id=$2 AND school_id=$3 RETURNING id", [salary, id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "That person is not in this school.");
    await audit(db.query, req.user, "staff.salary_changed", "user", id);
    res.json({ ok: true });
  });
  /* The month's pay sheet: what the attendance says each person is owed, and what has been saved or paid. */
  api.get("/payroll", can("setup"), async (req, res) => {
    const m = monthOf(req.query.month);
    const school = req.user.school_id;
    const count = await monthFor(db.query, school, m);
    const saved = await db.query("SELECT id, user_id, salary, unpaid_days, deduction, bonus, net, note, paid_on, mode FROM payroll WHERE school_id=$1 AND month=$2", [school, m]);
    const staff = (await db.query("SELECT id, name, role, salary, active FROM users WHERE school_id=$1 ORDER BY name, id", [school]))
      .filter((u) => saved.some((s) => s.user_id === u.id) || (u.active && u.salary > 0));
    const rows = staff.map((u) => {
      const a = count(u.id);
      const row = saved.find((s) => s.user_id === u.id);
      const deduction = owed(u.salary, m, a.unpaid);
      return { user_id: u.id, name: u.name, role: u.role, attendance: a, days: daysIn(m),
        ...(row ? { ...row, saved: true } : { id: null, salary: u.salary, unpaid_days: a.unpaid, deduction, bonus: 0, net: u.salary - deduction, note: "", paid_on: "", mode: "", saved: false }) };
    });
    res.json({ month: m, rows, total: rows.reduce((t, r) => t + r.net, 0), paid: rows.filter((r) => r.paid_on).reduce((t, r) => t + r.net, 0),
      unset: (await people(db.query, school)).filter((u) => !u.salary).length });
  });
  /* Saves one person's pay for the month. The deduction starts from the attendance and can be changed, with a note saying why. */
  api.post("/payroll", can("setup"), async (req, res) => {
    const m = monthOf(req.body.month);
    const school = req.user.school_id;
    const user = await one(db.query, "SELECT id, salary FROM users WHERE id=$1 AND school_id=$2", [whole(req.body.user_id, "Staff member", { min: 1 }), school]);
    if (!user) throw new ApiError(404, "That person is not in this school.");
    if (!user.salary) throw bad("Set this person's monthly salary first.");
    const existing = await one(db.query, "SELECT id, paid_on FROM payroll WHERE user_id=$1 AND month=$2", [user.id, m]);
    if (existing?.paid_on) throw new ApiError(409, "This salary is already marked as paid.");
    const unpaid = (await monthFor(db.query, school, m, user.id))(user.id).unpaid;
    const deduction = req.body.deduction === undefined || req.body.deduction === "" ? owed(user.salary, m, unpaid) : whole(req.body.deduction, "Deduction", { max: user.salary });
    const bonus = whole(req.body.bonus || 0, "Bonus", { max: 10_000_000 });
    const net = user.salary - deduction + bonus;
    const note = text(req.body.note, "Note", { required: false, max: 200 });
    const { id } = await one(db.query, `INSERT INTO payroll (school_id, user_id, month, salary, unpaid_days, deduction, bonus, net, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (user_id, month) DO UPDATE SET salary=excluded.salary, unpaid_days=excluded.unpaid_days, deduction=excluded.deduction, bonus=excluded.bonus, net=excluded.net, note=excluded.note RETURNING id`,
    [school, user.id, m, user.salary, unpaid, deduction, bonus, net, note]);
    await audit(db.query, req.user, "payroll.saved", "payroll", id, { month: m });
    res.json({ ok: true, id, net });
  });
  api.post("/payroll/:id/pay", can("setup"), async (req, res) => {
    const id = whole(req.params.id, "Salary", { min: 1 });
    const on = req.body.paid_on ? date(req.body.paid_on, "Date paid") : today();
    if (on > today()) throw bad("The date paid cannot be in the future.");
    const mode = oneOf(req.body.mode || "Bank transfer", ["Bank transfer", "Cash", "Cheque", "UPI"], "How it was paid");
    const rows = await db.query("UPDATE payroll SET paid_on=$1, mode=$2 WHERE id=$3 AND school_id=$4 AND paid_on='' RETURNING id", [on, mode, id, req.user.school_id]);
    if (!rows.length) throw new ApiError(409, "This salary was not found, or is already marked as paid.");
    await audit(db.query, req.user, "payroll.paid", "payroll", id, { on, mode });
    res.json({ ok: true });
  });
}
