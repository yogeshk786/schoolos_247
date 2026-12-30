import { PhotoBox, Performance } from "./performance.jsx";
import { ClassAndSection } from "./pick.jsx";
import { FeesToCharge, feesIn, chargedText } from "./charge.jsx";
import { useEffect, useState } from "react";
import { STAGE } from "./daily.jsx";
import { ACTIONS } from "./school.jsx";
import { Icon } from "./icons.jsx";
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
      {list.map((g) => <div className="row between" key={g.id}><span>{g.name}{g.relation && ` (${g.relation})`} · {g.phone || "no phone"}{g.signed_up && <> <span className="tag plain">uses the parent app</span></>}</span>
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

function History({ data }) {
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

const CERTIFICATE = { bonafide: "Bonafide certificate", character: "Character certificate", transfer: "Transfer certificate" };
const SERIAL = { bonafide: "BC", character: "CC", transfer: "TC" };

/* The printed certificate. It uses the details kept on the day it was issued. */
function Certificate({ c, school }) {
  const d = c.details;
  const cls = classOf(d);
  return (
    <section className="report letter certificate">
      <div className="report-head"><h2>{school.name}</h2><div>{[school.address, school.phone].filter(Boolean).join(" · ")}</div><b>{CERTIFICATE[c.kind]}</b></div>
      <div className="row between"><span>No. {SERIAL[c.kind]}/{String(c.serial).padStart(3, "0")}</span><span>Date: {nice(c.issued_on)}</span></div>
      {c.kind === "bonafide" && <p>This is to certify that <b>{d.name}</b>, child of <b>{d.parent}</b>, is a bona fide student of this school, studying in Class <b>{cls}</b>{d.academic_year && ` in the academic year ${d.academic_year}`}.
        {d.dob && ` Date of birth as per our records: ${nice(d.dob)}.`}{(d.enrolment_no || d.admission_no) && ` ${d.enrolment_no ? `Enrolment number: ${d.enrolment_no}.` : ""}${d.admission_no ? ` Admission number: ${d.admission_no}.` : ""}`}{d.purpose && ` This certificate is issued on request for: ${d.purpose}.`}</p>}
      {c.kind === "character" && <p>This is to certify that <b>{d.name}</b>, child of <b>{d.parent}</b>, has been a student of this school in Class <b>{cls}</b>{d.admission_no && ` (admission number ${d.admission_no})`}.
        To the best of our knowledge, the student's conduct and character have been <b>{d.conduct}</b>.{d.remarks && ` ${d.remarks}`}</p>}
      {c.kind === "transfer" && <table><tbody>
        <tr><th>Name of the student</th><td>{d.name}</td></tr><tr><th>Parent or guardian</th><td>{d.parent}</td></tr>
        <tr><th>Date of birth</th><td>{d.dob ? nice(d.dob) : "Not on record"}</td></tr><tr><th>Enrolment number</th><td>{[d.enrolment_no, d.admission_no && `register no. ${d.admission_no}`].filter(Boolean).join(" · ") || "-"}</td></tr>
        <tr><th>Date of admission</th><td>{d.admitted_on ? nice(d.admitted_on) : "Not on record"}</td></tr><tr><th>Class last studied</th><td>{cls}{d.academic_year && ` (${d.academic_year})`}</td></tr>
        <tr><th>Date of leaving</th><td>{nice(d.left_on)}</td></tr><tr><th>Reason for leaving</th><td>{d.reason}</td></tr>
        <tr><th>Conduct</th><td>{d.conduct}</td></tr><tr><th>School fees</th><td>{d.pending ? `${rs(d.pending)} still to be paid` : "All fees paid"}</td></tr>
        {d.remarks && <tr><th>Remarks</th><td>{d.remarks}</td></tr>}
      </tbody></table>}
      <div className="signs"><span>Prepared by</span><span>Principal</span><span>School seal</span></div>
    </section>
  );
}

/* Certificates issued to this student, and a short form to issue a new one. */
function Certificates({ studentId, me, reload }) {
  const list = useLoad(`/students/${studentId}/certificates`);
  const [kind, setKind] = useState("bonafide");
  const [show, setShow] = useState(null);
  if (show) return (
    <Modal title={CERTIFICATE[show.kind]} onClose={() => setShow(null)}>
      <p className="noprint"><button className="btn" onClick={() => window.print()}>Print or save as PDF</button></p>
      <Certificate c={show} school={me.school} />
    </Modal>
  );
  return (
    <div className="card"><h3>Certificates</h3>
      {list.data?.map((c) => <div className="row between item" key={c.id}><span><b>{CERTIFICATE[c.kind]}</b> <span className="mut">No. {SERIAL[c.kind]}/{String(c.serial).padStart(3, "0")} · {nice(c.issued_on)}{c.issued_by && ` · ${c.issued_by}`}</span></span>
        <button className="btn sm alt" onClick={() => setShow(c)}>Print</button></div>)}
      {list.data && !list.data.length && <p className="mut">None issued yet.</p>}
      {me.can.academics ? <details><summary className="mut">Issue a certificate</summary>
        <Form key={kind} button={`Issue ${CERTIFICATE[kind].toLowerCase()}`} onSubmit={async (f) => { const made = await api(`/students/${studentId}/certificates`, { method: "POST", body: { ...f, kind, mark_left: f.mark_left === "on" } }); await list.reload(); if (made.kind === "transfer") await reload(); setShow(made); }}>
          <div className="form"><Field label="Which certificate" name="pick" value={kind} onChange={(e) => setKind(e.target.value)} options={Object.entries(CERTIFICATE)} />
            {kind === "bonafide" && <Field label="What is it for? (optional)" name="purpose" placeholder="Bank account, passport, scholarship" />}
            {kind !== "bonafide" && <Field label="Conduct" name="conduct" defaultValue="Good" required />}
            {kind === "transfer" && <><Field label="Date of leaving" name="left_on" type="date" defaultValue={me.today} max={me.today} required /><Field label="Reason for leaving" name="reason" required /></>}
            {kind !== "bonafide" && <Field label="Remarks (optional)" name="remarks" />}</div>
          {kind === "transfer" && <label className="check"><input type="checkbox" name="mark_left" defaultChecked /> Also mark this student as transferred, so they leave the class lists</label>}
        </Form></details> : <p className="mut">The owner or principal issues certificates. You can print the ones above.</p>}
    </div>
  );
}

/* Which transport route the student is on. */
function Transport({ studentId, route, reload }) {
  const routes = useLoad("/routes");
  const open = (routes.data || []).filter((r) => r.active || r.id === route?.id);
  if (!routes.data || !open.length) return null;
  return (
    <div className="inline-form transport"><Form button="Save" reset={false} onSubmit={async (f) => { await api(`/students/${studentId}/route`, { method: "PUT", body: { route_id: f.route_id ? Number(f.route_id) : null } }); await reload(); return "Saved."; }}>
      <label>Transport route<select name="route_id" defaultValue={route?.id ?? ""}><option value="">Not on school transport</option>{open.map((r) => <option key={r.id} value={r.id}>{r.name} ({rs(r.fee)})</option>)}</select></label></Form></div>
  );
}

export function StudentAccount({ id, me, onClose, start = "overview" }) {
  const { data: a, error, reload } = useLoad(`/students/${id}`);
  const results = useLoad(`/students/${id}/performance`);
  const days = useLoad(`/students/${id}/attendance`);
  const [tab, setTab] = useState(start);
  const { run, notice } = useAction();
  const [paid, setPaid] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [waiving, setWaiving] = useState(null);
  if (!a) return <Modal title="Student" onClose={onClose}><Loading error={error} /></Modal>;
  const s = a.student;
  const latest = results.data?.exams.at(-1);
  const seen = days.data?.count || { present: 0, late: 0, absent: 0 };
  const counted = seen.present + seen.late + seen.absent; // approved leave does not count against a child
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
      <div className="profile">
        <PhotoBox s={s} onChange={reload} />
        <div className="about">
          <div className="enrol"><span className="mut">Enrolment number</span><b className="num">{s.enrolment_no || "Given on admission"}</b></div>
          <div>{s.parent} · {s.phone || "no phone"}</div>
          <div className="mut">{[s.dob && `Born ${nice(s.dob)}`, s.admitted_on && `Joined ${nice(s.admitted_on)}`, s.admission_no && `Register no. ${s.admission_no}`, s.discount_percent && `${s.discount_percent}% fee discount`].filter(Boolean).join(" · ")}</div>
          {a.siblings.length > 0 && <div className="mut">Brothers and sisters here: {a.siblings.map((x) => `${x.name} (${classOf(x)})`).join(", ")}{a.siblingDiscount && me.school.sibling_discount > 0 && ` · gets the ${me.school.sibling_discount}% sibling discount on new bills`}</div>}
          {s.medical && <p className="medical"><span className="tag amb">Medical</span> {s.medical}</p>}
        </div>
      </div>
      <div className="row noprint tabs" role="tablist">{[["overview", "Overview"], ["exams", "Exam results"], ["fees", "Fees"], ["papers", "Documents and transport"]].map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} className={`btn sm ${tab === key ? "" : "alt"}`} onClick={() => setTab(key)}>{label}</button>)}</div>
      {tab === "overview" && <>
        <div className="card figures three">
          <button className="figure" onClick={() => setTab("exams")}><span className="mut">{latest ? `Latest exam: ${latest.name}` : "Exam results"}</span><b className="num">{latest ? `${latest.percent}%` : "None yet"}</b>{latest && <span className="mut">Grade {latest.grade} · {latest.place} of {latest.of} in class</span>}</button>
          <div className="figure"><span className="mut">Attendance</span><b className="num">{counted ? `${Math.round(((seen.present + seen.late) / counted) * 100)}%` : "Not marked"}</b>{counted > 0 && <span className="mut">{seen.present + seen.late} of {counted} days</span>}</div>
          <button className="figure" onClick={() => setTab("fees")}><span className="mut">Fees pending</span><b className={`num ${a.balance > 0 ? "red" : ""}`}>{a.charged ? rs(a.balance) : "Not charged"}</b><span className="mut">{a.charged ? `Paid ${rs(a.paid)}` : "No fee has been charged yet"}</span></button>
        </div>
        <Guardians studentId={id} list={a.guardians} reload={reload} me={me} />
        <History data={days.data} />
      </>}
      {tab === "exams" && <Performance d={results.data} error={results.error} />}
      {tab === "fees" && <>
      {a.charged ? <p>Billed <b>{rs(a.billed)}</b> · Paid <b>{rs(a.paid)}</b> · Pending <b>{rs(a.balance)}</b></p>
        : <div className="card note amb"><b>Not charged yet</b><p>No fee has been charged to {s.name}, so nothing shows as pending.{!me.can.fees && " The owner can charge it from here or from Fee structure."}</p></div>}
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
      {me.can.fees && s.active && <ChargeLater a={a} me={me} reload={reload} />}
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
      </>}
      {tab === "papers" && <>
        <Transport studentId={id} route={a.route} reload={reload} />
        <Documents studentId={id} list={a.documents} reload={reload} />
        <Certificates studentId={id} me={me} reload={reload} />
      </>}
    </Modal>
  );
}

/* The fees of the class for a student who is already here. There is nothing to press until a fee is ticked. */
function ChargeLater({ a, me, reload }) {
  const [count, setCount] = useState(0);
  const s = a.student;
  return (
    <details open={!a.charged || undefined}><summary className="mut">Charge the fees of Class {classOf(s)}</summary>
      <Form button={count ? "Charge these fees" : null} reset={false} onSubmit={async (f) => { const { fees } = await api(`/students/${s.id}/fees`, { method: "POST", body: feesIn(f) }); await reload(); return chargedText(fees).trim(); }}>
        <FeesToCharge key={a.lines.length} me={me} cls={s.cls} section={s.section} joined={s.admitted_on} student={s.id} onCount={setCount} />
      </Form></details>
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
      {open && <StudentAccount id={open} me={me} start="fees" onClose={() => { setOpen(null); reload(); }} />}
      {remind && <Approval kind="reminder" ids={late.map((s) => s.id)} title="Fee reminders" onClose={() => setRemind(false)} />}
    </>
  );
}

/* The children on one route. Anyone in the office can add a child or take one off. */
function Riders({ id, routes, onClose, onChange }) {
  const students = useLoad("/students?view=names");
  const { run, busy, notice } = useAction();
  const route = routes.find((r) => r.id === id);
  const on = new Map(routes.flatMap((r) => r.riders.map((s) => [s.id, r.name])));
  const put = (student, to) => api(`/students/${student}/route`, { method: "PUT", body: { route_id: to } });
  const others = (students.data || []).filter((s) => s.active && !route.riders.some((r) => r.id === s.id));
  return (
    <Modal title={`Students on ${route.name}`} onClose={onClose}>
      {route.riders.map((s) => <div className="row between item" key={s.id}><span><b>{s.name}</b> <span className="mut">Class {classOf(s)}</span></span>
        <button className="btn sm alt" disabled={busy} onClick={() => run(async () => { await put(s.id, null); await onChange(); })}>Take off</button></div>)}
      {!route.riders.length && <p className="mut">Nobody is on this route yet.</p>}
      {notice}
      {!students.data ? <Loading error={students.error} /> :
        <Form button="Add to this route" onSubmit={async (f) => { await put(Number(f.student), id); await onChange(); return "Added."; }}>
          <Field label="Add a student" name="student" required options={[["", "Choose a student"], ...others.map((s) => [s.id, `${s.name} (${classOf(s)})${on.has(s.id) ? ` · moves from ${on.get(s.id)}` : ""}`])]} />
        </Form>}
    </Modal>
  );
}

/* Transport: each route has a fee for a period, and a list of the children who ride it. */
function Routes({ owner }) {
  const { data, error, reload } = useLoad("/routes");
  const [billing, setBilling] = useState(null);
  const [edit, setEdit] = useState(null);
  const [riders, setRiders] = useState(null);
  if (!data) return <Loading error={error} />;
  const fields = (r = {}) => <div className="form"><Field label="Route name" name="name" defaultValue={r.name} placeholder="Route 1: Station Road" required /><Field label="Fee per period (₹)" name="fee" type="number" min="0" defaultValue={r.fee} required />
    <Field label="Stops (optional)" name="stops" defaultValue={r.stops} placeholder="Station, Market, Temple" /><Field label="Vehicle (optional)" name="vehicle" defaultValue={r.vehicle} /></div>;
  return (
    <>
      <div className="card"><h3>Transport routes</h3>
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Route</th><th>Fee</th><th>Students</th><th></th></tr>
          {data.map((r) => <tr key={r.id}><td><b>{r.name}</b>{!r.active && <span className="tag amb">Closed</span>}<div className="mut">{[r.stops, r.vehicle].filter(Boolean).join(" · ")}</div></td><td data-label="Fee">{rs(r.fee)}</td><td data-label="Students"><button className="btn sm alt" onClick={() => setRiders(r.id)}>{r.students} · see or add</button></td>
            <td>{owner && <><button className="btn sm" disabled={!r.students || !r.fee} onClick={() => setBilling(r)}>Bill a period</button> <button className="btn sm alt" onClick={() => setEdit(r)}>Change</button></>}</td></tr>)}
        </tbody></table></div>
        {!data.length && <p className="mut">No routes yet.{owner && " Add one below, then choose the route on each student's record."}</p>}
        {data.length > 0 && <p className="mut">Press the number of students to see who is on a route, add a child or take one off. You can also choose the route on a child's own record.</p>}
        {owner && <details><summary className="mut">Add a route</summary>
          <Form button="Add route" onSubmit={async (f) => { await api("/routes", { method: "POST", body: { ...f, fee: Number(f.fee || 0) } }); await reload(); return "Added."; }}>{fields()}</Form></details>}
      </div>
      {edit && <Modal title={`Change ${edit.name}`} onClose={() => setEdit(null)}>
        <Form button="Save route" reset={false} onSubmit={async (f) => { await api(`/routes/${edit.id}`, { method: "PUT", body: { ...f, fee: Number(f.fee || 0), active: f.active === "on" } }); await reload(); setEdit(null); }}>
          {fields(edit)}<label className="check"><input type="checkbox" name="active" defaultChecked={edit.active} /> This route is running</label></Form></Modal>}
      {riders && <Riders id={riders} routes={data} onClose={() => setRiders(null)} onChange={reload} />}
      {billing && <Modal title={`Bill ${billing.name}`} onClose={() => setBilling(null)}>
        <p className="mut">Adds {rs(billing.fee)} to each of the {billing.students} student(s) on this route. A period is never billed twice.</p>
        <Form button="Bill students" reset={false} onSubmit={async (f) => `Billed ${(await api(`/routes/${billing.id}/bill`, { method: "POST", body: f })).billed} student(s).`}>
          <div className="form"><Field label="Period" name="period" placeholder="Jan 2027" required /><Field label="Due date" name="due_date" type="date" required /></div>
        </Form></Modal>}
    </>
  );
}

const OFTEN = { monthly: "Every month", quarterly: "Every quarter", annual: "Once a year" };
/* The students a bill did not reach, such as those who joined after it was made. Nothing is charged until the button is pressed. */
function Missed({ plan, me, onDone, onClose }) {
  const { last } = plan;
  const [picked, setPicked] = useState(() => new Set(last.missing.map((s) => s.id)));
  const { run, busy, notice } = useAction();
  const [due, setDue] = useState(() => { const d = new Date(`${me.today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 7); return d.toISOString().slice(0, 10); });
  const toggle = (id) => setPicked((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
  return (
    <Modal title={`${plan.name} ${last.period}, Class ${classOf(plan)}`} onClose={onClose}>
      <p>{last.missing.length === 1 ? "This student is in the class but has" : "These students are in the class but have"} not been charged {rs(plan.amount)} for {last.period}. Untick anyone who should not be. Each student's own discount comes off.</p>
      <fieldset className="picklist"><legend>{picked.size} of {last.missing.length} chosen</legend>
        <div className="scrollbox">{last.missing.map((s) => <label className="check" key={s.id}><input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} />{s.name} <span className="mut">{classOf(s)}</span></label>)}</div></fieldset>
      <div className="form"><label>{last.parts > 1 ? "Due date for the parts already due" : "Due date"}<input type="date" min={me.today} value={due} onChange={(e) => setDue(e.target.value)} /></label></div>
      {notice}
      <button className="btn" disabled={busy || !picked.size || !due} onClick={() => run(async () => {
        const { billed } = await api(`/plans/${plan.id}/missed`, { method: "POST", body: { period: last.period, due_date: due, student_ids: [...picked] } });
        await onDone(`Charged ${billed} student${billed === 1 ? "" : "s"} for ${plan.name} ${last.period}.`);
      })}>Charge {picked.size} student{picked.size === 1 ? "" : "s"}</button>
    </Modal>
  );
}

export function FeeStructure({ me }) {
  const { data, error, reload } = useLoad("/plans");
  const [billing, setBilling] = useState(null);
  const [missed, setMissed] = useState(null);
  const [done, setDone] = useState("");
  const owner = me.can.fees;
  if (!data) return <Loading error={error} />;
  const reached = (p) => (!p.students ? <span className="mut">No student is in this class</span>
    : !p.last ? <span className="mut">Not charged to anyone yet</span>
      : <>{p.last.period}: {p.last.charged} of {p.students}{p.last.missing.length > 0 && <div>{owner ? <button className="btn sm alt" onClick={() => { setDone(""); setMissed(p); }}>Charge {p.last.missing.length} not charged yet</button> : <span className="tag amb">{p.last.missing.length} not charged yet</span>}</div>}</>);
  return (
    <>
      <h2>Fee structure</h2>
      {done && <p className="ok" role="status">{done}</p>}
      <div className="card"><div className="wrap"><table className="cards"><tbody>
        <tr><th>Class</th><th>Fee</th><th>How often</th><th>Amount</th><th>Students charged</th><th></th></tr>
        {data.map((p) => <tr key={p.id}><td><b>{classOf(p)}</b></td><td data-label="Fee">{p.name}</td><td data-label="How often">{OFTEN[p.frequency]}</td><td data-label="Amount">{rs(p.amount)}</td><td data-label="Charged"><div>{reached(p)}</div></td>
          <td>{owner && <><button className="btn sm" onClick={() => { setDone(""); setBilling(p); }}>Bill a period</button> <button className="btn sm alt" onClick={async () => { await api(`/plans/${p.id}`, { method: "DELETE" }); reload(); }}>Remove</button></>}</td></tr>)}
      </tbody></table></div>{!data.length && <p className="mut">No fees set up yet.</p>}</div>
      {owner && <div className="card"><h3>Add or change a fee</h3>
        <p className="mut">Choose a section only if it pays a different amount from the rest of the class.</p>
        <Form button="Save fee" onSubmit={async (f) => { await api("/plans", { method: "POST", body: { ...f, amount: Number(f.amount) } }); await reload(); return "Saved."; }}>
          <div className="form"><ClassAndSection required none="Whole class" /><Field label="Fee name" name="name" placeholder="Tuition" required />
            <Field label="How often" name="frequency" options={Object.entries(OFTEN)} /><Field label="Amount each time (₹)" name="amount" type="number" min="1" required /></div>
        </Form></div>}
      <Routes owner={owner} />
      {missed && <Missed plan={missed} me={me} onClose={() => setMissed(null)} onDone={async (text) => { await reload(); setMissed(null); setDone(text); }} />}
      {billing && <Modal title={`Bill ${billing.name}, Class ${classOf(billing)}`} onClose={() => setBilling(null)}>
        <p className="mut">Adds {rs(billing.amount)} (less each student's discount) to {billing.students === 1 ? "the 1 student" : `all ${billing.students} students`} it is for. A period is never billed twice.</p>
        <Form button="Bill students" reset={false} onSubmit={async (f) => { const { billed } = await api(`/plans/${billing.id}/generate`, { method: "POST", body: f }); await reload(); return `Billed ${billed} student(s).`; }}>
          <div className="form"><Field label="Period" name="period" defaultValue={billing.next.period} required />
            <Field label="Due date" name="due_date" type="date" defaultValue={billing.next.due} required />
            <Field label="Monthly instalments" name="instalments" type="number" min="1" max="12" defaultValue="1" /></div>
        </Form></Modal>}
    </>
  );
}
