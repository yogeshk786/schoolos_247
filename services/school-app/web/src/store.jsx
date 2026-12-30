/* The school store. The school lists what it sells (things, courses and clubs, services), parents order from the parent app,
   and each order's amount goes onto the child's fees. The office marks an order ready and handed over. */
import { ClassesField } from "./pick.jsx";
import { useState } from "react";
import { api, useLoad, useAction, Form, Field, Modal, Loading, rs, classOf } from "./lib.jsx";
import { Bars } from "./charts.jsx";

const KIND = { item: "Item", course: "Course or club", service: "Service" };
const KINDS = { item: "Books, uniform and stationery", course: "Courses and clubs", service: "Services" };
const STATUS = { placed: ["amb", "New order"], ready: ["", "Ready to collect"], delivered: ["plain", "Handed over"], cancelled: ["red", "Cancelled"] };
const when = (iso) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const monthName = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const thisMonth = () => new Date().toLocaleDateString("en-CA").slice(0, 7);
const summary = (lines) => lines.map((l) => `${l.qty > 1 ? `${l.qty} × ` : ""}${l.name}`).join(", ");

/* A list of things with a number box each. picked is { productId: howMany }. */
function Basket({ products, picked, setPicked }) {
  // Counted from the latest basket, so two quick taps are two, not one.
  const add = (id, by) => setPicked((now) => ({ ...now, [id]: Math.max(0, Math.min(20, (now[id] || 0) + by)) }));
  return Object.keys(KINDS).filter((k) => products.some((p) => p.kind === k)).map((k) => (
    <div key={k}><h3 className="sub">{KINDS[k]}</h3>
      {products.filter((p) => p.kind === k).map((p) => (
        <div className="row between item" key={p.id}>
          <div><b>{p.name}</b> <span className="mut">{rs(p.price)}</span>{p.details && <div className="mut">{p.details}</div>}</div>
          <span className="row stepper"><button className="btn sm alt" aria-label={`One less ${p.name}`} disabled={!picked[p.id]} onClick={() => add(p.id, -1)}>−</button>
            <b aria-label={`${p.name}: how many`}>{picked[p.id] || 0}</b><button className="btn sm alt" aria-label={`One more ${p.name}`} onClick={() => add(p.id, 1)}>+</button></span>
        </div>))}
    </div>));
}
const linesOf = (picked) => Object.entries(picked).filter(([, n]) => n > 0).map(([id, qty]) => ({ product_id: Number(id), qty }));
const totalOf = (products, picked) => products.reduce((t, p) => t + p.price * (picked[p.id] || 0), 0);

function Orders({ products }) {
  const { data, error, reload } = useLoad("/store/orders");
  const students = useLoad("/students?view=names");
  const [taking, setTaking] = useState(false);
  const [picked, setPicked] = useState({});
  const [student, setStudent] = useState("");
  const { run, busy, notice } = useAction();
  if (!data) return <Loading error={error} />;
  const move = (o, status, ask) => { if (!ask || confirm(ask)) run(async () => { await api(`/store/orders/${o.id}/status`, { method: "POST", body: { status } }); await reload(); }); };
  const active = products.filter((p) => p.active);
  return (
    <>
      <div className="card">
        <div className="row between"><h3>Orders</h3>{active.length > 0 && <button className="btn sm" onClick={() => setTaking(true)}>Take an order at the counter</button>}</div>
        {notice}
        {data.map((o) => (
          <div className="row between item person" key={o.id}>
            <div className="about"><b>{o.student}</b> <span className="mut">Class {classOf(o)}</span><span className={`tag ${STATUS[o.status][0]}`}>{STATUS[o.status][1]}</span>
              <div className="mut">{summary(o.lines)} · {rs(o.total)} · {when(o.created_at)} · {o.by_parent ? "ordered by the parent" : "taken at the office"}{o.note && ` · "${o.note}"`}</div></div>
            <div className="row">
              {o.status === "placed" && <button className="btn sm" disabled={busy} onClick={() => move(o, "ready")}>Ready to collect</button>}
              {["placed", "ready"].includes(o.status) && <button className="btn sm alt" disabled={busy} onClick={() => move(o, "delivered")}>Handed over</button>}
              {["placed", "ready"].includes(o.status) && <button className="btn sm alt" disabled={busy} onClick={() => move(o, "cancelled", `Cancel ${o.student}'s order? Whatever is still unpaid comes off their fees.`)}>Cancel</button>}
            </div>
          </div>))}
        {!data.length && <p className="mut">No orders yet. Parents order from the Store tab of the parent app, and the order appears here.</p>}
      </div>
      {taking && <Modal title="Take an order" onClose={() => { setTaking(false); setPicked({}); }}>
        <label>For which student<select value={student} onChange={(e) => setStudent(e.target.value)}><option value="">Choose a student</option>
          {(students.data || []).filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name} ({classOf(s)})</option>)}</select></label>
        <Basket products={active} picked={picked} setPicked={setPicked} />
        <p><b>Total {rs(totalOf(active, picked))}</b> <span className="mut">This is added to the student's fees, to be paid at the counter as usual.</span></p>
        <button className="btn" disabled={busy || !student || !linesOf(picked).length} onClick={() => run(async () => { await api("/store/orders", { method: "POST", body: { student_id: Number(student), lines: linesOf(picked) } }); await reload(); setTaking(false); setPicked({}); })}>Place the order</button>
      </Modal>}
    </>
  );
}

/* The children who ordered one thing: the list for a course, or who is waiting for a book. */
function Buyers({ id }) {
  const { data, error } = useLoad(`/store/products/${id}/buyers`);
  if (!data) return <Loading error={error} />;
  return <>{data.map((b, i) => <div className="row between item" key={i}><span><b>{b.name}</b> <span className="mut">Class {classOf(b)}{b.qty > 1 && ` · ${b.qty}`}</span></span><span className={`tag ${STATUS[b.status][0]}`}>{STATUS[b.status][1]}</span></div>)}
    {!data.length && <p className="mut">Nobody has ordered this yet.</p>}</>;
}

function Catalogue({ d, reload }) {
  const [edit, setEdit] = useState(null);
  const [buyers, setBuyers] = useState(null);
  const save = async (f) => {
    const body = { kind: f.kind, name: f.name, details: f.details, price: Number(f.price || 0), classes: f.classes, vendor_id: f.vendor_id ? Number(f.vendor_id) : null, active: f.active !== "no" };
    await api(edit.id ? `/store/products/${edit.id}` : "/store/products", { method: edit.id ? "PUT" : "POST", body });
    await reload(); setEdit(null);
  };
  return (
    <div className="card">
      <div className="row between"><h3>What the store sells</h3>{d.edit && <button className="btn sm" onClick={() => setEdit({})}>Add something to sell</button>}</div>
      <div className="wrap"><table className="cards"><tbody>
        <tr><th>Name</th><th>Kind</th><th>Price</th><th>For classes</th><th>Sold by</th><th></th></tr>
        {d.products.map((p) => (
          <tr key={p.id} className={p.active ? "" : "struck"}><td><b>{p.name}</b>{p.details && <div className="mut">{p.details}</div>}</td><td data-label="Kind">{KIND[p.kind]}</td><td data-label="Price">{rs(p.price)}</td>
            <td data-label="For classes">{p.classes || "Every class"}</td><td data-label="Sold by">{p.vendor ? `${p.vendor} (school keeps ${p.commission}%)` : "The school"}</td>
            <td className="acts">{!p.active && <span className="tag plain">Not on sale</span>} <button className="btn sm alt" onClick={() => setBuyers(p)}>Who ordered</button> {d.edit && <button className="btn sm alt" onClick={() => setEdit(p)}>Change</button>}</td></tr>))}
      </tbody></table></div>
      {!d.products.length && <p className="mut">Nothing is on sale yet.{d.edit ? " Add a book set, the uniform, or a paid club or course." : ""}</p>}
      {edit && <Modal title={edit.id ? `Change ${edit.name}` : "Add something to sell"} onClose={() => setEdit(null)}>
        <Form button="Save" reset={false} onSubmit={save}>
          <div className="form">
            <Field label="Kind" name="kind" defaultValue={edit.kind || "item"} options={Object.entries(KIND)} />
            <Field label="Name" name="name" defaultValue={edit.name} required maxLength="80" placeholder="Class 5 book set" />
            <Field label="Price (₹)" name="price" type="number" min="0" required inputMode="numeric" defaultValue={edit.price ?? ""} />
            <Field label="Sold by" name="vendor_id" defaultValue={edit.vendor_id || ""} options={[["", "The school itself"], ...d.vendors.filter((v) => v.active || v.id === edit.vendor_id).map((v) => [v.id, `${v.name} (school keeps ${v.commission}%)`])]} />
            {edit.id && <Field label="On sale" name="active" defaultValue={edit.active ? "yes" : "no"} options={[["yes", "Yes"], ["no", "No, take it off sale"]]} />}
          </div>
          <ClassesField label="Who can order it" start={edit.classes} every="Every class" />
          <Field label="Details parents will see (optional)" name="details" defaultValue={edit.details} maxLength="300" placeholder="Saturdays 10 to 12, one term" />
        </Form></Modal>}
      {buyers && <Modal title={`Who ordered ${buyers.name}`} onClose={() => setBuyers(null)}><Buyers id={buyers.id} /></Modal>}
    </div>
  );
}

function Vendors({ d, reload }) {
  const [edit, setEdit] = useState(null);
  return (
    <div className="card">
      <div className="row between"><h3>Vendors</h3><button className="btn sm" onClick={() => setEdit({})}>Add a vendor</button></div>
      <p className="mut">A vendor is a shop or a teacher from outside who sells through your store. The school keeps a share of each sale and passes on the rest.</p>
      {d.vendors.map((v) => <div className="row between item" key={v.id}><span><b>{v.name}</b> <span className="mut">{v.phone}</span>{!v.active && <span className="tag plain">Not in use</span>}</span>
        <span className="row"><span className="tag plain">School keeps {v.commission}%</span><button className="btn sm alt" onClick={() => setEdit(v)}>Change</button></span></div>)}
      {!d.vendors.length && <p className="mut">No vendors yet. Everything is sold by the school itself.</p>}
      {edit && <Modal title={edit.id ? `Change ${edit.name}` : "Add a vendor"} onClose={() => setEdit(null)}>
        <Form button="Save" reset={false} onSubmit={async (f) => {
          await api(edit.id ? `/vendors/${edit.id}` : "/vendors", { method: edit.id ? "PUT" : "POST", body: { name: f.name, phone: f.phone, commission: Number(f.commission || 0), active: f.active !== "no" } });
          await reload(); setEdit(null);
        }}>
          <div className="form"><Field label="Name" name="name" defaultValue={edit.name} required maxLength="80" /><Field label="Phone" name="phone" defaultValue={edit.phone} inputMode="tel" />
            <Field label="School's share of each sale (%)" name="commission" type="number" min="0" max="100" defaultValue={edit.commission ?? 10} />
            {edit.id && <Field label="In use" name="active" defaultValue={edit.active ? "yes" : "no"} options={[["yes", "Yes"], ["no", "No"]]} />}</div>
        </Form></Modal>}
    </div>
  );
}

function Earnings() {
  const [month, setMonth] = useState(thisMonth);
  const { data: d, error } = useLoad(`/store/summary?month=${month}`);
  if (!d) return <Loading error={error} />;
  return (
    <>
      <div className="card figures three">
        <div className="figure"><span className="mut">Sold in {monthName(d.month)}</span><b className="num">{rs(d.sold)}</b></div>
        <div className="figure"><span className="mut">The school keeps</span><b className="num">{rs(d.school)}</b></div>
        <div className="figure"><span className="mut">To pass on to vendors</span><b className="num">{rs(d.sold - d.school)}</b></div>
      </div>
      <div className="card">
        <div className="row filters"><label className="inline">Month<input type="month" aria-label="Month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label></div>
        <h3>Sold, by kind</h3>
        <Bars label="Sold by kind" format={rs} rows={d.byKind.map((k) => ({ name: KINDS[k.kind], value: k.sold }))} />
        <h3 className="sub">Vendors</h3>
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Vendor</th><th>Sold</th><th>School keeps</th><th>To pass on</th></tr>
          {d.vendors.map((v) => <tr key={v.vendor}><td><b>{v.vendor}</b></td><td data-label="Sold">{rs(v.sold)}</td><td data-label="School keeps">{rs(v.school)}</td><td data-label="To pass on">{rs(v.owed)}</td></tr>)}
        </tbody></table></div>
        {!d.vendors.length && <p className="mut">Nothing was sold for a vendor this month.</p>}
        <p className="mut">Counted from orders placed in the month, leaving out cancelled ones. The money itself comes in through fees.</p>
      </div>
    </>
  );
}

export function Store() {
  const { data: d, error, reload } = useLoad("/store/products");
  const [tab, setTab] = useState("orders");
  if (!d) return <Loading error={error} />;
  const tabs = [["orders", "Orders"], ["items", "Items and courses"], d.edit && ["vendors", "Vendors"], d.edit && ["earnings", "Earnings"]].filter(Boolean);
  return (
    <>
      <h2>Store</h2>
      <div className="row noprint tabs">{tabs.map(([key, label]) => <button key={key} className={`btn sm ${tab === key ? "" : "alt"}`} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}</div>
      {tab === "orders" && <Orders products={d.products} />}
      {tab === "items" && <Catalogue d={d} reload={reload} />}
      {tab === "vendors" && <Vendors d={d} reload={reload} />}
      {tab === "earnings" && <Earnings />}
    </>
  );
}

/* The parent's side: what can be ordered for this child, and the orders already made. */
export function ChildStore({ child, onOrdered }) {
  const { data: d, error, reload } = useLoad(`/parent/children/${child.id}/store`);
  const [picked, setPicked] = useState({});
  const [note, setNote] = useState("");
  const { run, busy, notice } = useAction();
  if (!d) return <Loading error={error} />;
  const total = totalOf(d.products, picked);
  return (
    <>
      <div className="card"><h3 className="again">School store</h3>
        {!d.products.length && <p className="mut">The school has nothing on sale for this class at the moment.</p>}
        <Basket products={d.products} picked={picked} setPicked={setPicked} />
        {d.products.length > 0 && <>
          <label className="sub">Note for the school (optional)<input value={note} maxLength="200" placeholder="Uniform size, or anything else" onChange={(e) => setNote(e.target.value)} /></label>
          {notice}
          <div className="row between"><b>Total {rs(total)}</b>
            <button className="btn" disabled={busy || !linesOf(picked).length} onClick={() => run(async () => {
              const r = await api(`/parent/children/${child.id}/orders`, { method: "POST", body: { lines: linesOf(picked), note } });
              setPicked({}); setNote(""); await reload(); await onOrdered?.();
              return `Ordered. ${rs(r.total)} has been added to ${child.name}'s fees. The school will tell you when it is ready.`;
            })}>Place the order</button></div>
          <p className="mut">Nothing is paid here. The amount is added to the fees and paid to the school in the usual way.</p>
        </>}
      </div>
      <div className="card"><h3>Your orders</h3>
        {d.orders.map((o) => <div className="row between item" key={o.id}><div><b>{summary(o.lines)}</b><div className="mut">{rs(o.total)} · {when(o.created_at)}</div></div><span className={`tag ${STATUS[o.status][0]}`}>{STATUS[o.status][1]}</span></div>)}
        {!d.orders.length && <p className="mut">Nothing ordered yet.</p>}
      </div>
    </>
  );
}
