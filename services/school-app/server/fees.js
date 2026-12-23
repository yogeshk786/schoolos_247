/* Fee structure, billing in instalments, waivers, extra charges and collection summaries. */
import { ApiError, bad, text, whole, oneOf, date, today, token } from "./util.js";
import { can, audit } from "./access.js";
import { settle } from "./ledger.js";

const one = async (q, sql, params) => (await q(sql, params))[0];

/* The same day in a later month, or that month's last day if it is shorter. */
export function addMonths(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
/* Whole rupees that add up exactly; the first parts carry the remainder. */
const split = (total, parts) => Array.from({ length: parts }, (_, i) => Math.floor(total / parts) + (i < total % parts ? 1 : 0));

export function feeRoutes(api, { db }) {
  api.get("/plans", async (req, res) => res.json(await db.query("SELECT * FROM fee_plans WHERE school_id=$1 ORDER BY cls, name", [req.user.school_id])));
  api.post("/plans", can("fees"), async (req, res) => {
    const b = req.body;
    const plan = [text(b.cls, "Class", { max: 12 }).replace(/^class\s*/i, ""), text(b.name, "Fee name"), oneOf(b.frequency, ["monthly", "quarterly", "annual"], "Frequency"), whole(b.amount, "Amount", { min: 1 })];
    await db.tx(async (q) => {
      await q(`INSERT INTO fee_plans (school_id, cls, name, frequency, amount) VALUES ($1,$2,$3,$4,$5)
               ON CONFLICT (school_id, cls, name) DO UPDATE SET frequency=excluded.frequency, amount=excluded.amount`, [req.user.school_id, ...plan]);
      await audit(q, req.user, "fee.saved", "fee_plan", null, { cls: plan[0], name: plan[1], amount: plan[3] });
    });
    res.json({ ok: true });
  });
  api.delete("/plans/:id", can("fees"), async (req, res) => {
    const id = whole(req.params.id, "Fee", { min: 1 });
    const rows = await db.query("DELETE FROM fee_plans WHERE id=$1 AND school_id=$2 RETURNING name", [id, req.user.school_id]);
    if (rows.length) await audit(db.query, req.user, "fee.removed", "fee_plan", id, { name: rows[0].name });
    res.json({ ok: true });
  });

  /*
   * Bills one period of a fee to every active student in its class, optionally in monthly instalments.
   * A student already billed for that period is skipped, however many parts it was split into.
   */
  api.post("/plans/:id/generate", can("fees"), async (req, res) => {
    const planId = whole(req.params.id, "Fee", { min: 1 });
    const period = text(req.body.period, "Period", { max: 30 });
    const firstDue = date(req.body.due_date, "Due date");
    const parts = whole(req.body.instalments || 1, "Instalments", { min: 1, max: 12 });
    const billed = await db.tx(async (q) => {
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [req.user.school_id]);
      const plan = await one(q, "SELECT * FROM fee_plans WHERE id=$1 AND school_id=$2", [planId, req.user.school_id]);
      if (!plan) throw new ApiError(404, "Fee not found.");
      const key = `${plan.name.toLowerCase()}|${period.toLowerCase()}`;
      const students = await q(`SELECT s.id, s.discount_percent FROM students s WHERE s.school_id=$1 AND lower(s.cls)=lower($2) AND s.active
        AND NOT EXISTS (SELECT 1 FROM dues d WHERE d.student_id = s.id AND (d.key = $3 OR starts_with(d.key, $3 || '|')))`, [req.user.school_id, plan.cls.replace(/^class\s*/i, ""), key]);
      const amounts = split(plan.amount, parts);
      for (const s of students) {
        const discounts = split(Math.floor((plan.amount * s.discount_percent) / 100), parts);
        for (let i = 0; i < parts; i++) {
          await q(`INSERT INTO dues (school_id, student_id, plan_id, key, title, amount, discount, due_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [req.user.school_id, s.id, plan.id, parts === 1 ? key : `${key}|${i + 1}`,
              `${plan.name} · ${period}${parts === 1 ? "" : ` (${i + 1}/${parts})`}`, amounts[i], Math.min(discounts[i], amounts[i]), addMonths(firstDue, i)]);
        }
      }
      await audit(q, req.user, "fee.billed", "fee_plan", plan.id, { period, instalments: parts, billed: students.length });
      return students.length;
    });
    res.json({ billed });
  });

  /* A one-off charge for one student, such as a late fee or a lost book. */
  api.post("/students/:id/charges", can("fees"), async (req, res) => {
    const studentId = whole(req.params.id, "Student", { min: 1 });
    const title = text(req.body.title, "What the charge is for", { max: 80 });
    const amount = whole(req.body.amount, "Amount", { min: 1 });
    const due = req.body.due_date ? date(req.body.due_date, "Due date") : today();
    await db.tx(async (q) => {
      if (!(await one(q, "SELECT 1 FROM students WHERE id=$1 AND school_id=$2", [studentId, req.user.school_id]))) throw new ApiError(404, "Student not found.");
      const { id } = await one(q, "INSERT INTO dues (school_id, student_id, key, title, amount, due_date) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
        [req.user.school_id, studentId, `charge|${token()}`, title, amount, due]);
      await q("INSERT INTO adjustments (school_id, student_id, due_id, kind, amount, reason, created_by) VALUES ($1,$2,$3,'charge',$4,$5,$6)",
        [req.user.school_id, studentId, id, amount, title, req.user.id]);
      await audit(q, req.user, "fee.charged", "student", studentId, { title, amount });
    });
    res.json({ ok: true });
  });

  /* Forgives part or all of one fee. The original amount stays on record beside the reason. */
  api.post("/dues/:id/waive", can("fees"), async (req, res) => {
    const dueId = whole(req.params.id, "Fee", { min: 1 });
    const amount = whole(req.body.amount, "Amount", { min: 1 });
    const reason = text(req.body.reason, "Reason", { max: 200 });
    await db.tx(async (q) => {
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [req.user.school_id]);
      const due = await one(q, "SELECT * FROM dues WHERE id=$1 AND school_id=$2", [dueId, req.user.school_id]);
      if (!due) throw new ApiError(404, "Fee not found.");
      // Only what is still unpaid can be forgiven; money already paid would otherwise drop out of sight.
      const dues = await q("SELECT * FROM dues WHERE student_id=$1 AND school_id=$2", [due.student_id, req.user.school_id]);
      const payments = await q("SELECT * FROM payments WHERE student_id=$1 AND school_id=$2", [due.student_id, req.user.school_id]);
      const { open } = settle(dues, payments).lines.find((l) => l.id === due.id);
      if (amount > open) throw bad(`Only ₹${open} of this fee is unpaid.`);
      await q("UPDATE dues SET waived = waived + $1 WHERE id=$2", [amount, dueId]);
      await q("INSERT INTO adjustments (school_id, student_id, due_id, kind, amount, reason, created_by) VALUES ($1,$2,$3,'waiver',$4,$5,$6)",
        [req.user.school_id, due.student_id, dueId, amount, reason, req.user.id]);
      await audit(q, req.user, "fee.waived", "student", due.student_id, { title: due.title, amount, reason });
    });
    res.json({ ok: true });
  });

  /* Billed by fee head, and money received by day and mode between two dates. */
  api.get("/reports/fees", async (req, res) => {
    const from = req.query.from ? date(req.query.from, "From date") : `${today().slice(0, 7)}-01`;
    const to = req.query.to ? date(req.query.to, "To date") : today();
    res.json({
      from, to,
      heads: await db.query(`SELECT COALESCE(p.name, CASE WHEN d.key = 'opening' THEN 'Pending from before' ELSE 'Other' END) AS name,
          sum(d.amount - d.discount - d.waived)::int AS billed, sum(d.waived)::int AS waived
        FROM dues d LEFT JOIN fee_plans p ON p.id = d.plan_id WHERE d.school_id=$1 GROUP BY 1 ORDER BY 2 DESC`, [req.user.school_id]),
      collected: await db.query(`SELECT date, mode, sum(amount)::int AS total FROM payments
        WHERE school_id=$1 AND cancelled_reason IS NULL AND date BETWEEN $2 AND $3 GROUP BY date, mode ORDER BY date DESC, mode`, [req.user.school_id, from, to]),
    });
  });
}
