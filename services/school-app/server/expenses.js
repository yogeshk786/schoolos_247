/* Money going out: each expense as it is paid, a monthly budget for each kind of spending, and income set against spending.
   Salaries paid through payroll are counted here by themselves, so nobody types them twice. */
import { ApiError, bad, text, whole, date, today, oneOf } from "./util.js";
import { can, audit } from "./access.js";

const one = async (q, sql, params) => (await q(sql, params))[0];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const CATEGORIES = ["Electricity", "Water", "Rent", "Repairs and maintenance", "Stationery and printing", "Transport and fuel", "Events and functions", "Internet and phone", "Cleaning", "Other"];
const SALARIES = "Salaries";
const MODES = ["Cash", "Bank transfer", "UPI", "Cheque"];
const monthOf = (value) => {
  const m = String(value || today().slice(0, 7));
  if (!MONTH.test(m)) throw bad("The month looks like 2027-01.");
  return m;
};
const before = (m, n = 1) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 - n, 1)).toISOString().slice(0, 7);

/* What was spent in a month, by kind of spending, with salaries paid in that month added. */
async function spent(q, schoolId, m) {
  const rows = await q("SELECT category, sum(amount)::int AS total FROM expenses WHERE school_id=$1 AND date LIKE $2 AND cancelled_reason IS NULL GROUP BY category", [schoolId, `${m}-%`]);
  const salaries = (await one(q, "SELECT COALESCE(sum(net), 0)::int AS total FROM payroll WHERE school_id=$1 AND paid_on LIKE $2", [schoolId, `${m}-%`])).total;
  const by = new Map(rows.map((r) => [r.category, r.total]));
  if (salaries) by.set(SALARIES, (by.get(SALARIES) || 0) + salaries);
  return by;
}
const sum = (map) => [...map.values()].reduce((t, n) => t + n, 0);

/* Income and spending, month by month, for the analytics page. */
export async function moneyByMonth(q, schoolId, months = 6, upTo = today().slice(0, 7)) {
  const out = [];
  for (let n = months - 1; n >= 0; n--) {
    const m = before(upTo, n);
    const income = (await one(q, "SELECT COALESCE(sum(amount), 0)::int AS total FROM payments WHERE school_id=$1 AND date LIKE $2 AND cancelled_reason IS NULL", [schoolId, `${m}-%`])).total;
    const out_ = sum(await spent(q, schoolId, m));
    out.push({ month: m, income, spent: out_, left: income - out_ });
  }
  return out;
}

export function expenseRoutes(api, { db }) {
  /* The month's cash book: every expense, the total for each kind against its budget and against last month. */
  api.get("/expenses", can("expenses"), async (req, res) => {
    const m = monthOf(req.query.month);
    const school = req.user.school_id;
    const list = await db.query(`SELECT e.id, e.date, e.category, e.amount, e.paid_to, e.mode, e.note, e.cancelled_reason, u.name AS by FROM expenses e LEFT JOIN users u ON u.id = e.user_id
      WHERE e.school_id=$1 AND e.date LIKE $2 ORDER BY e.date DESC, e.id DESC`, [school, `${m}-%`]);
    const now = await spent(db.query, school, m);
    const was = await spent(db.query, school, before(m));
    const budgets = new Map((await db.query("SELECT category, monthly FROM budgets WHERE school_id=$1", [school])).map((b) => [b.category, b.monthly]));
    const names = [...new Set([...now.keys(), ...budgets.keys()])].sort((a, b) => (now.get(b) || 0) - (now.get(a) || 0) || a.localeCompare(b));
    const used = (await db.query("SELECT DISTINCT category FROM expenses WHERE school_id=$1", [school])).map((r) => r.category);
    res.json({
      month: m, list, total: sum(now), previous: sum(was),
      byCategory: names.map((category) => {
        const total = now.get(category) || 0;
        const last = was.get(category) || 0;
        const budget = budgets.get(category) || 0;
        // Worth a look: over its budget, or up by a quarter and by at least a thousand rupees on last month.
        return { category, total, last, budget, over: budget > 0 && total > budget, up: last > 0 && total >= last * 1.25 && total - last >= 1000 };
      }),
      categories: [...new Set([...CATEGORIES, ...used])], modes: MODES, canCancel: can.is(req.user, "fees"),
    });
  });
  api.post("/expenses", can("expenses"), async (req, res) => {
    const on = req.body.date ? date(req.body.date, "Date") : today();
    if (on > today()) throw bad("An expense cannot be dated in the future.");
    const category = text(req.body.category, "Kind of expense", { max: 40 });
    if (category.toLowerCase() === SALARIES.toLowerCase()) throw bad("Salaries are counted from Payroll. Mark the salary as paid there.");
    const values = [req.user.school_id, on, category, whole(req.body.amount, "Amount", { min: 1, max: 100_000_000 }), text(req.body.paid_to, "Paid to", { required: false, max: 80 }),
      oneOf(req.body.mode || "Cash", MODES, "How it was paid"), text(req.body.note, "Note", { required: false, max: 200 }), req.user.id];
    const { id } = await one(db.query, "INSERT INTO expenses (school_id, date, category, amount, paid_to, mode, note, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id", values);
    await audit(db.query, req.user, "expense.recorded", "expense", id, { category, amount: values[3] });
    res.json({ ok: true, id });
  });
  /* A wrong entry is cancelled with a reason, never deleted, so the cash book always adds up. */
  api.post("/expenses/:id/cancel", can("fees"), async (req, res) => {
    const id = whole(req.params.id, "Expense", { min: 1 });
    const reason = text(req.body.reason, "Reason", { max: 200 });
    const rows = await db.query("UPDATE expenses SET cancelled_reason=$1 WHERE id=$2 AND school_id=$3 AND cancelled_reason IS NULL RETURNING id", [reason, id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "That expense was not found, or is already cancelled.");
    await audit(db.query, req.user, "expense.cancelled", "expense", id, { reason });
    res.json({ ok: true });
  });
  /* A monthly limit for one kind of spending. Zero takes the limit away. */
  api.put("/budgets", can("fees"), async (req, res) => {
    const category = text(req.body.category, "Kind of expense", { max: 40 });
    const monthly = whole(req.body.monthly, "Monthly budget", { max: 100_000_000 });
    if (monthly) await db.query("INSERT INTO budgets (school_id, category, monthly) VALUES ($1,$2,$3) ON CONFLICT (school_id, category) DO UPDATE SET monthly=excluded.monthly", [req.user.school_id, category, monthly]);
    else await db.query("DELETE FROM budgets WHERE school_id=$1 AND category=$2", [req.user.school_id, category]);
    await audit(db.query, req.user, "budget.changed", "school", req.user.school_id, { category, monthly });
    res.json({ ok: true });
  });
  /* Fees received against money spent, for the last six months. */
  api.get("/money", can("fees"), async (req, res) => res.json(await moneyByMonth(db.query, req.user.school_id)));
}
