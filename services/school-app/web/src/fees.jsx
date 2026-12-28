import { useEffect, useState } from "react";
import { STAGE } from "./daily.jsx";
import { ACTIONS } from "./school.jsx";
import { Icon } from "./shell.jsx";
import { api, useLoad, useAction, useShown, Form, Field, Modal, Loading, rs, nice, byClass, classOf, waLink, Files, FileField, attach } from "./lib.jsx";
import qrcode from "qrcode-generator";

const Meter = ({ label, value, share }) => (
  <div className="meter" title={`${label}: ${value}`}>
    <div className="row"><span>{label}</span><span className="mut">{value}</span></div>
    <div className="bar"><i style={{ width: `${Math.round(share * 100)}%` }} /></div>
  </div>
);

export function Dashboard({ go, me }) {
  const { data: d, error } = useLoad("/dashboard");
  if (!d) return <Loading error={error} />;
  const card = (icon, title, value, sub) => <div className="card stat"><div><div className="mut">{title}</div><div className="num">{value}</div><div className="mut">{sub}</div></div><Icon name={icon} /></div>;
  const ages = [["Not due yet", d.ageing.notDue], ["1–30 days late", d.ageing.d30], ["31–60 days late", d.ageing.d60], ["Over 60 days late", d.ageing.older]];
  const oldest = Math.max(1, ...ages.map((a) => a[1]));
  const todo = [
    d.followUps > 0 && [`${d.followUps} admission follow-up(s) due`, "Admissions", "Follow up"],
    d.pendingLeave > 0 && [`${d.pendingLeave} leave request(s) waiting`, "Leave", "Review"],
    d.overdue > 0 && [`${rs(d.overdue)} in fees is overdue`, "Pending fees", "See who"],
    d.students === 0 && ["Add your students to get started", "Students", "Add"],
  ].filter(Boolean);
  return (
    <>
      <div className="row between"><div><h2>Welcome, {me.user.name}</h2></div><span className="mut">{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</span></div>
      <div className="grid kpi">
        {card("Fee structure", "Billed", rs(d.billed), `${d.students} students`)}
        {card("money", "Collected", rs(d.paid), d.billed ? `${Math.round((d.paid / d.billed) * 100)}% of billed` : "Nothing billed yet")}
        {card("Pending fees", "Pending", rs(d.balance), `${rs(d.overdue)} overdue`)}
        {card("Reports", "Collected today", rs(d.todayByMode.reduce((t, x) => t + x.total, 0)), d.todayByMode.map((x) => `${x.mode} ${rs(x.total)}`).join(" · ") || "No payments yet")}
        {card("Attendance", "Present today", (d.attendance.present || 0) + (d.attendance.late || 0), `${d.attendance.absent || 0} absent · ${d.attendance.excused || 0} excused`)}
        {card("Admissions", "Open enquiries", d.pipeline.reduce((t, x) => t + x.n, 0), d.pipeline.map((x) => `${STAGE[x.status]} ${x.n}`).join(" · ") || "None")}
      </div>
      <div className="two">
        <div className="card alerts"><h3>Needs attention</h3>{todo.map(([text, page, button]) => <div className="row" key={text}><span>{text}</span><button className="btn sm alt" onClick={() => go(page)}>{button}</button></div>)}{!todo.length && <p className="mut">Nothing is waiting for you.</p>}</div>
        <div className="card"><h3>How old is the pending fee?</h3>{ages.map(([label, amount]) => <Meter key={label} label={label} value={rs(amount)} share={amount / oldest} />)}</div>
        <div className="card"><h3>Collection by class</h3>{d.classes.map((c) => <Meter key={c.cls} label={`Class ${c.cls} · ${c.students} students`} value={`${rs(c.paid)} of ${rs(c.billed)} · ${rs(c.balance)} pending`} share={c.billed ? c.paid / c.billed : 0} />)}{!d.classes.length && <p className="mut">No students yet.</p>}</div>
        {d.recent.length > 0 && <div className="card"><h3>Recent activity</h3>{d.recent.map((e) => <div className="item" key={e.id}>{e.who}: {ACTIONS[e.action] || e.action}<div className="mut">{new Date(e.created_at).toLocaleString("en-IN")}</div></div>)}</div>}
      </div>
    </>
  );
}

/* Nothing reaches a parent until the owner has seen the list and approved it. */
export function Approval({ kind, ids, title, extra, onClose }) {
  const { run, busy, notice } = useAction();
  const [preview, setPreview] = useState(null);
  const [skip, setSkip] = useState(new Set());
  const [result, setResult] = useState(null);
  // Loads once. The list is fixed for as long as this window is open.
  useEffect(() => { run(async () => setPreview(await api("/messages/preview", { method: "POST", body: { kind, ids, ...extra } }))); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = preview?.drafts.filter((x) => !skip.has(x.id)) || [];
  return (
    <Modal title={title} onClose={onClose}>
      {notice}
      {result ? <p className="ok">{result}</p> : preview && (
        <>
          <div className="scroll">{preview.drafts.map((x) => (
            <label className="row" key={x.id}><input type="checkbox" checked={!skip.has(x.id)} onChange={() => setSkip((s) => { const n = new Set(s); n.delete(x.id) || n.add(x.id); return n; })} /> {x.label}</label>
          ))}</div>
          {preview.noPhone.length > 0 && <p className="err">No phone number: {preview.noPhone.join(", ")}</p>}
          {preview.drafts[0] && <div className="card pre">{preview.drafts[0].body}</div>}
          <button className="btn" disabled={busy || !chosen.length} onClick={() => run(async () => {
            const r = await api("/messages/approve", { method: "POST", body: { kind, ids: chosen.map((x) => x.id), ...extra } });
            setResult(r.mode === "cloud" ? `${r.queued} message(s) passed to WhatsApp. Check Messages for any failures.` : `${r.queued} message(s) approved. Open Messages and send each one from your WhatsApp.`);
          })}>Approve {chosen.length} message(s)</button>
        </>
      )}
    </Modal>
  );
}

/* A guardian counts as checked only after someone at the school has confirmed it. Only then can they get a parent login. */
function Guardians({ studentId, list, reload, me }) {
  const { run, busy, notice } = useAction();
  const [invite, setInvite] = useState(null);
  const act = (g, action) => api(`/students/${studentId}/guardians/${g.id}/${action}`, { method: "POST" });
  const message = invite && `${me.school.name}: set up your parent login at ${location.origin}/parent\nYour code is ${invite.code}. It works once, for ${invite.days} days.`;
  return (
    <div className="card"><h3>Guardians</h3>
      {list.map((g) => <div className="row between" key={g.id}><span>{g.name}{g.relation && ` (${g.relation})`} · {g.phone || "no phone"}{g.signed_up && <span className="tag"> uses the parent app</span>}</span>
        <span className="row">{!g.verified_at
          ? <button className="btn sm alt" disabled={busy} onClick={() => run(async () => { await act(g, "verify"); await reload(); })}>Mark as checked</button>
          : me.can.invite && <>
            <button className="btn sm alt" disabled={busy || !g.phone} onClick={() => run(async () => { setInvite(await act(g, "invite")); await reload(); })}>{g.signed_up ? "New code (resets password)" : "Parent login code"}</button>
            <button className="btn sm alt" disabled={busy} onClick={() => run(async () => { await act(g, "revoke"); setInvite(null); await reload(); })}>Stop access</button></>}</span></div>)}
      {invite && <div className="card"><div>Code for {invite.name}: <b className="num">{invite.code}</b></div><p className="mut">Shown only now. Give it only to this parent.</p>
        <a className="btn sm" href={waLink(invite.phone, message)} target="_blank" rel="noreferrer">Send on WhatsApp</a></div>}
      {notice}
      <details><summary className="mut">Add another guardian</summary>
        <Form button="Add guardian" onSubmit={async (f) => { await api(`/students/${studentId}/guardians`, { method: "POST", body: f }); await reload(); return "Added."; }}>
          <div className="form"><Field label="Name" name="name" required /><Field label="Phone" name="phone" inputMode="tel" required /><Field label="Relation" name="relation" placeholder="Father" /></div>
        </Form></details>
    </div>
  );
}

function History({ studentId }) {
  const { data } = useLoad(`/students/${studentId}/attendance`);
  if (!data?.days.length) return null;
  const { present, late, absent, excused } = data.count;
  return (
    <details><summary>Attendance: {present + late} present ({late} late), {absent} absent, {excused} excused</summary>
      <div className="scroll">{data.days.map((d) => <div key={d.date}>{nice(d.date)} · {d.status}{d.reason && <span className="mut"> (changed: {d.reason})</span>}</div>)}</div>
    </details>
  );
}

/* A square code a phone camera can read. It opens the address it is given. */
function Qr({ text, size = 108 }) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const n = code.getModuleCount();
  const cells = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (code.isDark(r, c)) cells.push(`M${c} ${r}h1v1h-1z`);
  return <svg className="qr" width={size} height={size} viewBox={`-2 -2 ${n + 4} ${n + 4}`} role="img" aria-label="QR code"><rect x="-2" y="-2" width={n + 4} height={n + 4} fill="#fff" /><path d={cells.join("")} fill="#000" /></svg>;
}

const DOCUMENTS = ["Birth certificate", "Transfer certificate", "Aadhaar or ID proof", "Photo", "Previous marksheet", "Other"];

/* Papers kept with the student: certificates, ID proof, a photo. */
function Documents({ studentId, list, reload }) {
  const { run, notice } = useAction();
  return (
    <div className="card"><h3>Documents</h3>
      {!list.length && <p className="mut">Nothing kept yet. Add a birth certificate, transfer certificate or ID proof.</p>}
      <Files list={list} onRemove={(f) => { if (confirm(`Remove ${f.name}?`)) run(async () => { await api(`/files/${f.id}/delete`, { method: "POST" }); await reload(); }); }} />
      {notice}
      <details><summary className="mut">Add a document</summary>
        <Form button="Add document" onSubmit={async (f) => { if (!(await attach("student", studentId, f.file, f.label))) throw new Error("Choose a file first."); await reload(); return "Added."; }}>
          <div className="form"><Field label="What is it?" name="label" options={DOCUMENTS} /><FileField label="PDF or photo" /></div>
        </Form><p className="mut">Photos are made smaller before they are sent. A PDF can be up to 1.3 MB.</p></details>
    </div>
  );
}

export function StudentAccount({ id, me, onClose }) {
  const { data: a, error, reload } = useLoad(`/students/${id}`);
  const { run, notice } = useAction();
  const [paid, setPaid] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [waiving, setWaiving] = useState(null);
  if (!a) return <Modal title="Student" onClose={onClose}><Loading error={error} /></Modal>;
  const s = a.student;
  if (receipt) {
    return (
      <Modal title={`Receipt #${receipt.receipt_no}`} onClose={() => setReceipt(null)}>
        <h2>{me.school.name}</h2><div className="mut">{me.school.address} {me.school.phone}</div>
        <table><tbody>
          <tr><th>Date</th><td>{nice(receipt.date)}</td></tr><tr><th>Student</th><td>{s.name}, Class {s.cls}</td></tr><tr><th>Parent</th><td>{s.parent}</td></tr>
          <tr><th>Amount received</th><td><b>{rs(receipt.amount)}</b></td></tr><tr><th>Mode</th><td>{receipt.mode} {receipt.ref}</td></tr><tr><th>Balance now</th><td>{rs(a.balance)}</td></tr>
        </tbody></table>
        <div className="row qr-row"><Qr text={a.statement} /><span className="mut">Scan to check this receipt and see the fee statement.</span></div>
        <p className="noprint"><button className="btn" onClick={() => window.print()}>Print or save as PDF</button></p>
      </Modal>
    );
  }
  return (
    <Modal title={`${s.name} · Class ${classOf(s)}`} onClose={onClose}>
      <div className="mut">{s.parent} · {s.phone || "no phone"}{s.admission_no && ` · Adm. no. ${s.admission_no}`}{s.discount_percent ? ` · ${s.discount_percent}% discount` : ""}</div>
      {s.medical && <div className="card note amb"><p><b>Medical:</b> {s.medical}</p></div>}
      <p>Billed <b>{rs(a.billed)}</b> · Paid <b>{rs(a.paid)}</b> · Pending <b>{rs(a.balance)}</b></p>
      <Guardians studentId={id} list={a.guardians} reload={reload} me={me} />
      <History studentId={id} />
      <Documents studentId={id} list={a.documents} reload={reload} />
      <div className="link">Parent's statement link: <a href={a.statement} target="_blank" rel="noreferrer">{a.statement}</a></div>
      <div className="wrap"><table><tbody>
        {a.lines.map((l) => <tr key={l.id}><td>{l.title}{l.discount ? ` (discount ${rs(l.discount)})` : ""}</td><td>due {nice(l.due_date)}</td><td>{rs(l.net)}</td><td>{l.open ? `${rs(l.open)} pending` : <span className="tag">{l.net === 0 && l.waived ? "Waived" : "Paid"}</span>}{me.can.fees && l.open > 0 && <button className="btn sm alt" onClick={() => setWaiving(l)}>Waive</button>}</td></tr>)}
        {a.payments.map((p) => (
          <tr key={"p" + p.id}><td>Receipt #{p.receipt_no}{p.cancelled_reason && <span className="tag red"> cancelled: {p.cancelled_reason}</span>}</td><td>{nice(p.date)} · {p.mode}</td><td>{rs(p.amount)}</td>
            <td>{!p.cancelled_reason && <><button className="btn sm alt" onClick={() => setReceipt(p)}>Receipt</button>{me.can.fees && <button className="btn sm alt" onClick={() => setCancelling(p)}>Cancel</button>}</>}</td></tr>
        ))}
      </tbody></table></div>
      {cancelling && (
        <Form button={`Cancel receipt #${cancelling.receipt_no}`} onSubmit={async (f) => { await api(`/payments/${cancelling.id}/cancel`, { method: "POST", body: f }); setCancelling(null); await reload(); }}>
          <Field label="Why? (for example, cheque bounced)" name="reason" required />
        </Form>
      )}
      {waiving && (
        <Form key={waiving.id} button={`Waive on ${waiving.title}`} onSubmit={async (f) => { await api(`/dues/${waiving.id}/waive`, { method: "POST", body: { ...f, amount: Number(f.amount) } }); setWaiving(null); await reload(); }}>
          <div className="form"><Field label="Amount to waive" name="amount" type="number" min="1" max={waiving.open} defaultValue={waiving.open} required /><Field label="Reason" name="reason" required /></div>
        </Form>
      )}
      {me.can.fees && <details><summary className="mut">Add a one-off charge</summary>
        <Form button="Add charge" onSubmit={async (f) => { await api(`/students/${id}/charges`, { method: "POST", body: { ...f, amount: Number(f.amount) } }); await reload(); return "Added."; }}>
          <div className="form"><Field label="What for" name="title" required /><Field label="Amount" name="amount" type="number" min="1" required /><Field label="Due date" name="due_date" type="date" defaultValue={me.today} /></div>
        </Form></details>}
      {paid && <div className="card">Saved as receipt #{paid.receiptNo}. {paid.message?.status === "ready" && <a className="btn sm" target="_blank" rel="noreferrer" href={waLink(paid.message.phone, paid.message.body)} onClick={() => run(() => api(`/messages/${paid.message.id}/sent`, { method: "POST" }))}>Send receipt on WhatsApp</a>}{paid.message?.status === "sent" && "Receipt sent on WhatsApp."}{paid.message?.status === "failed" && "WhatsApp could not send it. See Messages."}</div>}
      {notice}
      {a.balance > 0 && (
        <>
          <h3>Record a payment</h3>
          <Form key={a.balance} button="Save payment" onSubmit={async (f) => {
            setPaid(await api(`/students/${id}/payments`, { method: "POST", body: { ...f, amount: Number(f.amount) } }));
            await reload();
          }}>
            <div className="form">
              <Field label="Amount" name="amount" type="number" min="1" max={a.balance} defaultValue={a.balance} required />
              <Field label="Mode" name="mode" options={["UPI", "Cash", "Cheque", "Bank transfer", "Online"]} />
              <Field label="Date" name="date" type="date" defaultValue={me.today} max={me.today} />
              <Field label="Reference" name="ref" />
            </div>
          </Form>
        </>
      )}
    </Modal>
  );
}

function downloadCsv(rows) {
  // A leading quote stops spreadsheet programs running a cell as a formula.
  const cell = (v) => `"${String(v ?? "").replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" }));
  a.download = "pending-fees.csv";
  a.click();
  api("/exports", { method: "POST", body: { report: "Pending fees CSV" } }).catch(() => {});
  URL.revokeObjectURL(a.href);
}

export function Dues({ me }) {
  const { data, error, reload } = useLoad("/students?view=owing");
  const [open, setOpen] = useState(null);
  const [remind, setRemind] = useState(false);
  const [cls, setCls] = useState("");
  const list = (data || []).filter((s) => s.balance > 0 && (!cls || s.cls === cls)).sort((a, b) => b.daysLate - a.daysLate);
  const [shown, more] = useShown(list, cls);
  if (!data) return <Loading error={error} />;
  const late = list.filter((s) => s.overdue > 0 && s.active);
  return (
    <>
      <div className="row between"><h2>Who owes fees</h2>
        <div className="row">
          <button className="btn alt" onClick={() => downloadCsv([["Student", "Class", "Parent", "Phone", "Pending", "Overdue", "Days late"], ...list.map((s) => [s.name, classOf(s), s.parent, s.phone, s.balance, s.overdue, s.daysLate])])}>Download CSV</button>
          {me.can.message && <button className="btn" disabled={!late.length} onClick={() => setRemind(true)}>Remind {late.length} overdue…</button>}
        </div></div>
      <div className="card">
        <label>Class<select value={cls} onChange={(e) => setCls(e.target.value)}><option value="">All classes</option>{[...new Set(data.map((s) => s.cls))].sort(byClass).map((c) => <option key={c}>{c}</option>)}</select></label>
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Student</th><th>Class</th><th>Parent</th><th>Pending</th><th>Status</th><th></th></tr>
          {shown.map((s) => <tr key={s.id}><td><b>{s.name}</b></td><td data-label="Class">{classOf(s)}</td><td data-label="Parent">{s.parent}</td><td data-label="Pending">{rs(s.balance)}</td>
            <td>{s.daysLate > 0 ? <span className="tag red">{s.daysLate} days overdue</span> : <span className="tag amb">Due {nice(s.oldestDue)}</span>}</td>
            <td><button className="btn sm alt" onClick={() => setOpen(s.id)}>Record payment</button></td></tr>)}
        </tbody></table></div>
        {more}
        {!list.length && <p className="mut">No pending fees.</p>}
      </div>
      {open && <StudentAccount id={open} me={me} onClose={() => { setOpen(null); reload(); }} />}
      {remind && <Approval kind="reminder" ids={late.map((s) => s.id)} title="Fee reminders" onClose={() => setRemind(false)} />}
    </>
  );
}

export function FeeStructure({ me }) {
  const { data, error, reload } = useLoad("/plans");
  const [billing, setBilling] = useState(null);
  const owner = me.can.fees;
  if (!data) return <Loading error={error} />;
  return (
    <>
      <h2>Fee structure</h2>
      <div className="card"><div className="wrap"><table><tbody>
        <tr><th>Class</th><th>Fee</th><th>How often</th><th>Amount</th><th></th></tr>
        {data.map((p) => <tr key={p.id}><td>{p.cls}</td><td>{p.name}</td><td>{p.frequency}</td><td>{rs(p.amount)}</td>
          <td>{owner && <><button className="btn sm" onClick={() => setBilling(p)}>Bill a period</button> <button className="btn sm alt" onClick={async () => { await api(`/plans/${p.id}`, { method: "DELETE" }); reload(); }}>Remove</button></>}</td></tr>)}
      </tbody></table></div>{!data.length && <p className="mut">No fees set up yet.</p>}</div>
      {owner && <div className="card"><h3>Add or change a fee</h3>
        <Form button="Save fee" onSubmit={async (f) => { await api("/plans", { method: "POST", body: { ...f, amount: Number(f.amount) } }); await reload(); return "Saved."; }}>
          <div className="form"><Field label="Class" name="cls" required /><Field label="Fee name" name="name" placeholder="Tuition" required />
            <Field label="How often" name="frequency" options={["monthly", "quarterly", "annual"]} /><Field label="Amount per period (₹)" name="amount" type="number" min="1" required /></div>
        </Form></div>}
      {billing && <Modal title={`Bill ${billing.name}, Class ${billing.cls}`} onClose={() => setBilling(null)}>
        <p className="mut">Adds {rs(billing.amount)} (less each student's discount) to every student in the class. A period is never billed twice.</p>
        <Form button="Bill students" reset={false} onSubmit={async (f) => `Billed ${(await api(`/plans/${billing.id}/generate`, { method: "POST", body: f })).billed} student(s).`}>
          <div className="form"><Field label="Period" name="period" placeholder={billing.frequency === "monthly" ? "Jan 2027" : billing.frequency === "quarterly" ? "Q4 2026-27" : "2027-28"} required />
            <Field label="Due date" name="due_date" type="date" required />
            <Field label="Monthly instalments" name="instalments" type="number" min="1" max="12" defaultValue="1" /></div>
        </Form></Modal>}
    </>
  );
}
