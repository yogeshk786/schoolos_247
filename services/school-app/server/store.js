/* The school store: books, uniform and stationery, paid courses and clubs, and services, sold by the school or by a vendor
   who gives the school a share. A parent orders from the parent app; the amount goes onto the child's fee account,
   so it is collected and receipted like any other fee. No money moves here. */
import { ApiError, bad, text, whole, today, oneOf, token } from "./util.js";
import { can, audit } from "./access.js";
import { reaches } from "./notices.js";
import { settle } from "./ledger.js";

const one = async (q, sql, params) => (await q(sql, params))[0];
const KINDS = ["item", "course", "service"];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
const PRODUCTS = `SELECT p.id, p.kind, p.name, p.details, p.price, p.classes, p.vendor_id, p.active, v.name AS vendor, COALESCE(v.commission, 0) AS commission FROM products p LEFT JOIN vendors v ON v.id = p.vendor_id`;
const ORDERS = `SELECT o.id, o.status, o.total, o.note, o.created_at, o.student_id, o.due_id, s.name AS student, s.cls, s.section, (o.guardian_id IS NOT NULL) AS by_parent FROM orders o JOIN students s ON s.id = o.student_id`;
const withLines = async (q, orders) => {
  if (!orders.length) return [];
  const lines = await q("SELECT order_id, name, kind, qty, price FROM order_lines WHERE order_id = ANY($1::int[]) ORDER BY name", [orders.map((o) => o.id)]);
  return orders.map((o) => ({ ...o, lines: lines.filter((l) => l.order_id === o.id).map(({ name, kind, qty, price }) => ({ name, kind, qty, price })) }));
};

/* Makes an order and puts its total on the student's fee account, due in a week. */
async function place(q, { schoolId, student, guardianId = null, user = null, lines, note }) {
  if (!Array.isArray(lines) || !lines.length) throw bad("Choose at least one thing to order.");
  if (lines.length > 20) throw bad("An order can have at most 20 different things.");
  const picked = [];
  for (const l of lines) {
    const p = await one(q, `${PRODUCTS} WHERE p.id=$1 AND p.school_id=$2 AND p.active`, [whole(l.product_id, "Item", { min: 1 }), schoolId]);
    if (!p || !reaches(p.classes, student)) throw new ApiError(404, "One of these is not available for this class.");
    picked.push({ ...p, qty: whole(l.qty || 1, "How many", { min: 1, max: 20 }) });
  }
  const total = picked.reduce((t, p) => t + p.price * p.qty, 0);
  const title = `Store: ${picked[0].name}${picked.length > 1 ? ` and ${picked.length - 1} more` : ""}`.slice(0, 80);
  const order = await one(q, "INSERT INTO orders (school_id, student_id, guardian_id, user_id, total, note) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [schoolId, student.id, guardianId, user?.id ?? null, total, note]);
  for (const p of picked) {
    await q("INSERT INTO order_lines (school_id, order_id, product_id, name, kind, qty, price, vendor_id, commission) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [schoolId, order.id, p.id, p.name, p.kind, p.qty, p.price, p.vendor_id, p.commission]);
  }
  if (total > 0) {
    const due = await one(q, "INSERT INTO dues (school_id, student_id, key, title, amount, due_date) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [schoolId, student.id, `store|${order.id}|${token()}`, title, total, addDays(today(), 7)]);
    await q("INSERT INTO adjustments (school_id, student_id, due_id, kind, amount, reason, created_by) VALUES ($1,$2,$3,'charge',$4,$5,$6)", [schoolId, student.id, due.id, total, title, user?.id ?? null]);
    await q("UPDATE orders SET due_id=$1 WHERE id=$2", [due.id, order.id]);
  }
  return { id: order.id, total };
}

export function storeRoutes(api, { db }) {
  /* ---------- what is sold ---------- */
  api.get("/store/products", can("store"), async (req, res) => res.json({
    products: await db.query(`${PRODUCTS} WHERE p.school_id=$1 ORDER BY p.active DESC, p.kind, p.name`, [req.user.school_id]),
    vendors: await db.query("SELECT id, name, phone, commission, active FROM vendors WHERE school_id=$1 ORDER BY active DESC, name", [req.user.school_id]),
    edit: can.is(req.user, "fees"),
  }));
  const productBody = async (req) => {
    const vendor = req.body.vendor_id ? whole(req.body.vendor_id, "Vendor", { min: 1 }) : null;
    if (vendor && !(await one(db.query, "SELECT 1 FROM vendors WHERE id=$1 AND school_id=$2", [vendor, req.user.school_id]))) throw new ApiError(404, "That vendor was not found.");
    return [oneOf(req.body.kind || "item", KINDS, "Kind"), text(req.body.name, "Name", { max: 80 }), text(req.body.details, "Details", { required: false, max: 300 }),
      whole(req.body.price, "Price", { max: 1_000_000 }), text(req.body.classes, "Classes", { required: false, max: 120 }), vendor];
  };
  api.post("/store/products", can("fees"), async (req, res) => {
    const p = await productBody(req);
    const { id } = await one(db.query, "INSERT INTO products (school_id, kind, name, details, price, classes, vendor_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [req.user.school_id, ...p]);
    await audit(db.query, req.user, "store.product_saved", "product", id, { name: p[1], price: p[3] });
    res.json({ ok: true, id });
  });
  api.put("/store/products/:id", can("fees"), async (req, res) => {
    const id = whole(req.params.id, "Item", { min: 1 });
    const p = await productBody(req);
    const rows = await db.query("UPDATE products SET kind=$1, name=$2, details=$3, price=$4, classes=$5, vendor_id=$6, active=$7 WHERE id=$8 AND school_id=$9 RETURNING id", [...p, req.body.active !== false, id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "That item was not found.");
    await audit(db.query, req.user, "store.product_saved", "product", id, { name: p[1], price: p[3] });
    res.json({ ok: true });
  });
  /* Who has ordered one thing: the list of children on a course, or who is waiting for a book. */
  api.get("/store/products/:id/buyers", can("store"), async (req, res) => res.json(await db.query(`SELECT s.name, s.cls, s.section, l.qty, o.status, o.created_at FROM order_lines l JOIN orders o ON o.id = l.order_id
    JOIN students s ON s.id = o.student_id WHERE l.product_id=$1 AND l.school_id=$2 AND o.status <> 'cancelled' ORDER BY s.cls, s.name`, [whole(req.params.id, "Item", { min: 1 }), req.user.school_id])));

  /* ---------- vendors ---------- */
  const vendorBody = (b) => [text(b.name, "Vendor's name", { max: 80 }), text(b.phone, "Phone", { required: false, max: 20 }), whole(b.commission || 0, "School's share %", { max: 100 })];
  api.post("/vendors", can("fees"), async (req, res) => {
    const v = vendorBody(req.body);
    const { id } = await one(db.query, "INSERT INTO vendors (school_id, name, phone, commission) VALUES ($1,$2,$3,$4) RETURNING id", [req.user.school_id, ...v]);
    await audit(db.query, req.user, "store.vendor_saved", "vendor", id, { name: v[0], share: v[2] });
    res.json({ ok: true, id });
  });
  api.put("/vendors/:id", can("fees"), async (req, res) => {
    const id = whole(req.params.id, "Vendor", { min: 1 });
    const v = vendorBody(req.body);
    const rows = await db.query("UPDATE vendors SET name=$1, phone=$2, commission=$3, active=$4 WHERE id=$5 AND school_id=$6 RETURNING id", [...v, req.body.active !== false, id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "That vendor was not found.");
    await audit(db.query, req.user, "store.vendor_saved", "vendor", id, { name: v[0], share: v[2] });
    res.json({ ok: true });
  });

  /* ---------- orders ---------- */
  api.get("/store/orders", can("store"), async (req, res) => res.json(await withLines(db.query, await db.query(`${ORDERS} WHERE o.school_id=$1 ORDER BY (o.status='placed') DESC, o.id DESC LIMIT 300`, [req.user.school_id]))));
  /* The office takes an order at the counter for a student. */
  api.post("/store/orders", can("store"), async (req, res) => {
    const student = await one(db.query, "SELECT id, cls, section FROM students WHERE id=$1 AND school_id=$2 AND active", [whole(req.body.student_id, "Student", { min: 1 }), req.user.school_id]);
    if (!student) throw new ApiError(404, "That student was not found.");
    const made = await db.tx(async (q) => {
      const o = await place(q, { schoolId: req.user.school_id, student, user: req.user, lines: req.body.lines, note: text(req.body.note, "Note", { required: false, max: 200 }) });
      await audit(q, req.user, "store.order_placed", "order", o.id, { total: o.total });
      return o;
    });
    res.json({ ok: true, ...made });
  });
  /* Ready to collect, handed over, or cancelled. Cancelling takes whatever is still unpaid off the fee account. */
  api.post("/store/orders/:id/status", can("store"), async (req, res) => {
    const status = oneOf(req.body.status, ["ready", "delivered", "cancelled"], "Status");
    const school = req.user.school_id;
    await db.tx(async (q) => {
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [school]);
      const o = await one(q, "SELECT id, status, student_id, due_id FROM orders WHERE id=$1 AND school_id=$2", [whole(req.params.id, "Order", { min: 1 }), school]);
      if (!o) throw new ApiError(404, "That order was not found.");
      if (["delivered", "cancelled"].includes(o.status)) throw new ApiError(409, `This order is already ${o.status}.`);
      if (status === "cancelled" && o.due_id) {
        const dues = await q("SELECT * FROM dues WHERE student_id=$1 AND school_id=$2", [o.student_id, school]);
        const payments = await q("SELECT * FROM payments WHERE student_id=$1 AND school_id=$2", [o.student_id, school]);
        const open = settle(dues, payments).lines.find((l) => l.id === o.due_id)?.open || 0;
        if (open > 0) {
          await q("UPDATE dues SET waived = waived + $1 WHERE id=$2", [open, o.due_id]);
          await q("INSERT INTO adjustments (school_id, student_id, due_id, kind, amount, reason, created_by) VALUES ($1,$2,$3,'waiver',$4,'Store order cancelled',$5)", [school, o.student_id, o.due_id, open, req.user.id]);
        }
      }
      await q("UPDATE orders SET status=$1 WHERE id=$2", [status, o.id]);
      await audit(q, req.user, "store.order_changed", "order", o.id, { status });
    });
    res.json({ ok: true });
  });

  /* What the store brought in during a month: by kind, and for each vendor what was sold, the school's share and what is owed to them. */
  api.get("/store/summary", can("fees"), async (req, res) => {
    const m = String(req.query.month || today().slice(0, 7));
    if (!MONTH.test(m)) throw bad("The month looks like 2027-01.");
    const lines = await db.query(`SELECT l.kind, l.qty, l.price, l.commission, v.name AS vendor FROM order_lines l JOIN orders o ON o.id = l.order_id LEFT JOIN vendors v ON v.id = l.vendor_id
      WHERE l.school_id=$1 AND o.status <> 'cancelled' AND to_char(o.created_at AT TIME ZONE '${process.env.SCHOOL_TZ || "Asia/Kolkata"}', 'YYYY-MM') = $2`, [req.user.school_id, m]);
    const amount = (l) => l.qty * l.price;
    const share = (l) => (l.vendor ? Math.round((amount(l) * l.commission) / 100) : amount(l));
    const vendors = [...new Set(lines.filter((l) => l.vendor).map((l) => l.vendor))].sort().map((name) => {
      const mine = lines.filter((l) => l.vendor === name);
      const sold = mine.reduce((t, l) => t + amount(l), 0);
      const kept = mine.reduce((t, l) => t + share(l), 0);
      return { vendor: name, sold, school: kept, owed: sold - kept };
    });
    res.json({
      month: m, sold: lines.reduce((t, l) => t + amount(l), 0), school: lines.reduce((t, l) => t + share(l), 0),
      byKind: KINDS.map((kind) => ({ kind, sold: lines.filter((l) => l.kind === kind).reduce((t, l) => t + amount(l), 0) })), vendors,
    });
  });
}

/* The parent's side. childOf(req) gives the parent's own child, or refuses. */
export function parentStoreRoutes(router, { db, limit, childOf }) {
  router.get("/children/:id/store", async (req, res) => {
    const c = await childOf(req);
    const products = (await db.query(`${PRODUCTS} WHERE p.school_id=$1 AND p.active ORDER BY p.kind, p.name`, [req.parent.school_id])).filter((p) => reaches(p.classes, c));
    const orders = await withLines(db.query, await db.query(`${ORDERS} WHERE o.school_id=$1 AND o.student_id=$2 ORDER BY o.id DESC LIMIT 50`, [req.parent.school_id, c.id]));
    res.json({
      products: products.map(({ id, kind, name, details, price, vendor }) => ({ id, kind, name, details, price, vendor })),
      orders: orders.map(({ id, status, total, created_at, lines }) => ({ id, status, total, created_at, lines })),
    });
  });
  router.post("/children/:id/orders", limit("order", 20, 60), async (req, res) => {
    const c = await childOf(req);
    const made = await db.tx((q) => place(q, { schoolId: req.parent.school_id, student: c, guardianId: req.parent.id, lines: req.body.lines, note: text(req.body.note, "Note", { required: false, max: 200 }) }));
    res.json({ ok: true, ...made });
  });
}
