/* Fee structure, billing in instalments, waivers, extra charges and collection summaries. */
import { ApiError, bad, text, whole, oneOf, date, today, token } from "./util.js";
import { can, audit } from "./access.js";
import { settle } from "./ledger.js";
import { planOverview, feesFor, chargeStudent, chargeClass, chargeMissed } from "./charging.js";

export { addMonths, siblingsAfterFirst } from "./charging.js";

const one = async (q, sql, params) => (await q(sql, params))[0];

export function feeRoutes(api, { db }) {
  /* ---------- transport: routes, who is on them, and billing a route ---------- */
  api.get("/routes", async (req, res) => res.json(await db.query(`SELECT r.id, r.name, r.stops, r.fee, r.vehicle, r.active,
      (SELECT count(*)::int FROM students s WHERE s.route_id = r.id AND s.active) AS students,
      COALESCE((SELECT json_agg(json_build_object('id', s.id, 'name', s.name, 'cls', s.cls, 'section', s.section) ORDER BY s.cls, s.name, s.id) FROM students s WHERE s.route_id = r.id AND s.active), '[]'::json) AS riders
    FROM routes r WHERE r.school_id=$1 ORDER BY r.active DESC, r.name`, [req.user.school_id])));
  const routeBody = (b) => [text(b.name, "Route name", { max: 60 }), text(b.stops, "Stops", { required: false, max: 300 }), whole(b.fee, "Fee", { max: 1_000_000 }), text(b.vehicle, "Vehicle", { required: false, max: 60 })];
  api.post("/routes", can("fees"), async (req, res) => {
    const r = routeBody(req.body);
    if (await one(db.query, "SELECT 1 FROM routes WHERE school_id=$1 AND lower(name)=lower($2)", [req.user.school_id, r[0]])) throw new ApiError(409, "There is already a route with that name.");
    const { id } = await one(db.query, "INSERT INTO routes (school_id, name, stops, fee, vehicle) VALUES ($1,$2,$3,$4,$5) RETURNING id", [req.user.school_id, ...r]);
    await audit(db.query, req.user, "route.saved", "route", id, { name: r[0], fee: r[2] });
    res.json({ ok: true, id });
  });
  api.put("/routes/:id", can("fees"), async (req, res) => {
    const id = whole(req.params.id, "Route", { min: 1 });
    const r = routeBody(req.body);
    if (await one(db.query, "SELECT 1 FROM routes WHERE school_id=$1 AND lower(name)=lower($2) AND id<>$3", [req.user.school_id, r[0], id])) throw new ApiError(409, "There is already a route with that name.");
    const rows = await db.query("UPDATE routes SET name=$1, stops=$2, fee=$3, vehicle=$4, active=$5 WHERE id=$6 AND school_id=$7 RETURNING id", [...r, req.body.active !== false, id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "Route not found.");
    await audit(db.query, req.user, "route.saved", "route", id, { name: r[0], fee: r[2] });
    res.json({ ok: true });
  });
  /* Bills one period of the route's fee to every student on it. A student already billed for that period is skipped. */
  api.post("/routes/:id/bill", can("fees"), async (req, res) => {
    const id = whole(req.params.id, "Route", { min: 1 });
    const period = text(req.body.period, "Period", { max: 30 });
    const due = date(req.body.due_date, "Due date");
    const billed = await db.tx(async (q) => {
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [req.user.school_id]);
      const route = await one(q, "SELECT * FROM routes WHERE id=$1 AND school_id=$2", [id, req.user.school_id]);
      if (!route) throw new ApiError(404, "Route not found.");
      if (!route.fee) throw bad("Set a fee for this route first.");
      const key = `transport|${period.toLowerCase()}`;
      const riders = await q("SELECT s.id FROM students s WHERE s.school_id=$1 AND s.route_id=$2 AND s.active AND NOT EXISTS (SELECT 1 FROM dues d WHERE d.student_id = s.id AND d.key = $3)", [req.user.school_id, id, key]);
      for (const s of riders) await q("INSERT INTO dues (school_id, student_id, key, title, amount, due_date) VALUES ($1,$2,$3,$4,$5,$6)", [req.user.school_id, s.id, key, `Transport · ${route.name} · ${period}`, route.fee, due]);
      await audit(q, req.user, "route.billed", "route", id, { name: route.name, period, billed: riders.length });
      return riders.length;
    });
    res.json({ billed });
  });

  /* Every fee, with who it reaches, the newest period charged and who was missed. */
  api.get("/plans", async (req, res) => res.json(await planOverview(db.query, req.user.school_id)));
  /* What a student joining this class would be charged. */
  api.get("/plans/for", async (req, res) => {
    const joined = req.query.joined ? date(req.query.joined, "Date of admission") : "";
    res.json(await feesFor(db.query, req.user.school_id, { cls: text(req.query.cls, "Class", { max: 20 }), section: text(req.query.section, "Section", { required: false, max: 8 }), joined, student: req.query.student ? whole(req.query.student, "Student", { min: 1 }) : 0 }));
  });
  api.post("/plans", can("fees"), async (req, res) => {
    const b = req.body;
    let cls = text(b.cls, "Class", { max: 12 }).replace(/^class\s*/i, "");
    let section = text(b.section, "Section", { required: false, max: 8 }).toUpperCase();
    const [name, frequency, amount] = [text(b.name, "Fee name"), oneOf(b.frequency, ["monthly", "quarterly", "annual"], "Frequency"), whole(b.amount, "Amount", { min: 1 })];
    await db.tx(async (q) => {
      // "2-A" typed as a class means section A of class 2, unless the school really has a class called 2-A.
      if (!section && cls.includes("-")) {
        const known = await q("SELECT cls, section FROM classes WHERE school_id=$1 UNION SELECT cls, section FROM students WHERE school_id=$1 AND active", [req.user.school_id]);
        const hit = !known.some((k) => k.cls.toLowerCase() === cls.toLowerCase()) && known.find((k) => k.section && `${k.cls}-${k.section}`.toLowerCase() === cls.toLowerCase());
        if (hit) ({ cls, section } = hit);
      }
      await q(`INSERT INTO fee_plans (school_id, cls, section, name, frequency, amount) VALUES ($1,$2,$3,$4,$5,$6)
               ON CONFLICT (school_id, cls, section, name) DO UPDATE SET frequency=excluded.frequency, amount=excluded.amount`, [req.user.school_id, cls, section, name, frequency, amount]);
      await audit(q, req.user, "fee.saved", "fee_plan", null, { cls: cls + (section && `-${section}`), name, amount });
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
   * Bills one period of a fee to every active student it reaches, optionally in monthly instalments.
   * A student already billed for that period is skipped, however many parts it was split into.
   */
  api.post("/plans/:id/generate", can("fees"), async (req, res) => {
    const id = whole(req.params.id, "Fee", { min: 1 });
    const bill = { period: text(req.body.period, "Period", { max: 30 }), due: date(req.body.due_date, "Due date"), parts: whole(req.body.instalments || 1, "Instalments", { min: 1, max: 12 }) };
    res.json(await db.tx((q) => chargeClass(q, req.user, id, bill)));
  });
  /* Charges the newest period to the students named, who joined later or were left out. */
  api.post("/plans/:id/missed", can("fees"), async (req, res) => {
    const id = whole(req.params.id, "Fee", { min: 1 });
    const ids = (Array.isArray(req.body.student_ids) ? req.body.student_ids : []).map((v) => whole(v, "Student", { min: 1 }));
    if (!ids.length) throw bad("Choose at least one student.");
    const bill = { ids, period: text(req.body.period, "Period", { max: 30 }), due: date(req.body.due_date, "Due date") };
    res.json(await db.tx((q) => chargeMissed(q, req.user, id, bill)));
  });
  /* Charges one student who is already here the fees of their class. */
  api.post("/students/:id/fees", can("fees"), async (req, res) => {
    const id = whole(req.params.id, "Student", { min: 1 });
    res.json({ ok: true, fees: await db.tx((q) => chargeStudent(q, req.user, id, req.body.fees)) });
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
      heads: await db.query(`SELECT COALESCE(p.name, CASE WHEN d.key = 'opening' THEN CASE WHEN d.title = 'Pending from before' THEN d.title ELSE 'School fees from your ERP' END WHEN d.key LIKE 'transport|%' THEN 'Transport' ELSE 'Other' END) AS name,
          sum(d.amount - d.discount - d.waived)::int AS billed, sum(d.waived)::int AS waived
        FROM dues d LEFT JOIN fee_plans p ON p.id = d.plan_id WHERE d.school_id=$1 GROUP BY 1 ORDER BY 2 DESC`, [req.user.school_id]),
      collected: await db.query(`SELECT date, mode, sum(amount)::int AS total FROM payments
        WHERE school_id=$1 AND cancelled_reason IS NULL AND date BETWEEN $2 AND $3 GROUP BY date, mode ORDER BY date DESC, mode`, [req.user.school_id, from, to]),
    });
  });
}
