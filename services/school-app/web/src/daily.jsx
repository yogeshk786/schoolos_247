/* Daily operations: admissions, attendance, leave, notices and fee reports. */
import { useState } from "react";
import { api, useLoad, useAction, Form, Field, Modal, Loading, rs, nice, byClass, classOf } from "./lib.jsx";
import { Approval } from "./fees.jsx";

export const STAGE = { new: "New", contacted: "Contacted", visit: "Visit booked", applied: "Applied", documents: "Documents pending", offered: "Offered", admitted: "Admitted", lost: "Not joining" };
const EVENT = { call: "Phone call", visit: "Visit", message: "Message", note: "Note", stage: "Stage" };
const open = (l) => l.status !== "admitted" && l.status !== "lost";

function Enquiry({ lead, me, people, onChange, onClose }) {
  const events = useLoad(`/leads/${lead.id}/events`);
  const [stage, setStage] = useState(lead.status);
  const [message, setMessage] = useState(false);
  const changed = async () => { await onChange(); await events.reload(); };
  return (
    <Modal title={`${lead.child} · Class ${lead.cls}`} onClose={onClose}>
      <div className="mut">{lead.parent} · {lead.phone || "no phone"} · {lead.source}</div>
      {lead.note && <p>{lead.note}</p>}
      {lead.lost_reason && <p className="err">Not joining: {lead.lost_reason}</p>}
      {lead.status === "admitted" && <p className="ok" role="status">Admitted. The child is now in Students.</p>}
      {lead.status !== "admitted" && (
        <>
          <Form button="Save" reset={false} onSubmit={async (f) => { await api(`/leads/${lead.id}`, { method: "PUT", body: f }); await changed(); return f.status === "admitted" ? "Admitted. The child is now in Students." : "Saved."; }}>
            <div className="form">
              <Field label="Stage" name="status" value={stage} onChange={(e) => setStage(e.target.value)} options={Object.entries(STAGE)} />
              <Field label="Followed up by" name="owner_id" defaultValue={lead.owner_id ?? ""} options={[["", "Nobody yet"], ...people.map((p) => [p.id, p.name])]} />
              <Field label="Next follow-up" name="follow_up" type="date" defaultValue={lead.follow_up} />
              <Field label="Priority" name="priority" defaultValue={lead.priority} options={[["normal", "Normal"], ["high", "High"], ["low", "Low"]]} />
              {stage === "admitted" && <><Field label="Section" name="section" /><Field label="Admission no." name="admission_no" /></>}
              {stage === "lost" && lead.status !== "lost" && <Field label="Why are they not joining?" name="lost_reason" required />}
            </div>
          </Form>
          <h3>Record a call or visit</h3>
          <Form button="Add to history" onSubmit={async (f) => { await api(`/leads/${lead.id}/events`, { method: "POST", body: f }); await changed(); return "Recorded."; }}>
            <div className="form">
              <Field label="Kind" name="kind" options={["call", "visit", "message", "note"].map((k) => [k, EVENT[k]])} />
              <Field label="What happened" name="note" required />
              <Field label="Next follow-up" name="follow_up" type="date" min={me.today} />
            </div>
          </Form>
          {me.can.message && lead.phone && <p><button className="btn sm alt" onClick={() => setMessage(true)}>Draft a WhatsApp follow-up</button></p>}
        </>
      )}
      <h3>History</h3>
      {events.data?.map((e) => <div key={e.id}><b>{EVENT[e.kind]}</b> · {e.kind === "stage" ? e.note.replace(/\w+/, (w) => STAGE[w] || w).replace(/→ (\w+)/, (_, w) => `→ ${STAGE[w] || w}`) : e.note}
        <div className="mut">{new Date(e.created_at).toLocaleString("en-IN")} · {e.who || "Website"}</div></div>)}
      {events.data && !events.data.length && <p className="mut">Nothing recorded yet.</p>}
      {message && <Approval kind="enquiry" ids={[lead.id]} title="Follow up" onClose={() => setMessage(false)} />}
    </Modal>
  );
}

export function Admissions({ me }) {
  const { data, error, reload } = useLoad("/leads");
  const people = useLoad("/assignees");
  const report = useLoad("/leads/report");
  const [view, setView] = useState("open");
  const [chosen, setChosen] = useState(null);
  if (!data || !people.data) return <Loading error={error || people.error} />;
  const form = `${location.origin}/enquiry/${me.school.slug}`;
  const overdue = (l) => open(l) && l.follow_up && l.follow_up <= me.today;
  const list = data.filter((l) => view === "all" || (view === "open" ? open(l) : view === "due" ? overdue(l) : l.status === view))
    .sort((a, b) => Number(overdue(b)) - Number(overdue(a)) || b.id - a.id);
  const lead = data.find((l) => l.id === chosen);
  const changed = async () => { await reload(); await report.reload(); };
  return (
    <>
      <h2>Admissions</h2>
      <div className="card"><h3>Your public enquiry form</h3><p className="mut">Share this link on WhatsApp, your website or a poster.</p>
        <a className="link" href={form} target="_blank" rel="noreferrer">{form}</a></div>
      <div className="card">
        <label>Show<select value={view} onChange={(e) => setView(e.target.value)}>
          <option value="open">All open enquiries</option><option value="due">Follow-up due ({data.filter(overdue).length})</option>
          {Object.entries(STAGE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}<option value="all">Everything</option></select></label>
        <div className="wrap"><table><tbody>
          <tr><th>Child</th><th>Class</th><th>Parent</th><th>Stage</th><th>Follow up</th><th>By</th><th></th></tr>
          {list.map((l) => <tr key={l.id}><td><b>{l.child}</b>{l.priority === "high" && <span className="tag red"> High</span>}</td><td>{l.cls}</td><td>{l.parent}<div className="mut">{l.phone}</div></td><td>{STAGE[l.status]}</td>
            <td>{l.follow_up && <span className={overdue(l) ? "tag red" : "mut"}>{nice(l.follow_up)}</span>}</td><td>{l.owner}</td>
            <td><button className="btn sm alt" onClick={() => setChosen(l.id)}>Open</button></td></tr>)}
        </tbody></table></div>{!list.length && <p className="mut">Nothing here.</p>}
      </div>
      <div className="card"><h3>Add a walk-in or phone enquiry</h3>
        <Form button="Add enquiry" onSubmit={async (f) => { await api("/leads", { method: "POST", body: f }); await changed(); return "Added."; }}>
          <div className="form"><Field label="Child's name" name="child" required /><Field label="Class" name="cls" required /><Field label="Parent's name" name="parent" required />
            <Field label="Phone" name="phone" inputMode="tel" /><Field label="Source" name="source" options={["Walk-in", "Phone call", "Parent referral", "Other"]} />
            <Field label="Next follow-up" name="follow_up" type="date" defaultValue={me.today} /><Field label="Note" name="note" /></div>
        </Form></div>
      {report.data && <div className="card"><h3>Where admissions come from</h3><div className="wrap"><table><tbody>
        <tr><th>Source</th><th>Enquiries</th><th>Admitted</th><th>Rate</th></tr>
        {report.data.sources.map((s) => <tr key={s.name}><td>{s.name}</td><td>{s.total}</td><td>{s.admitted}</td><td>{Math.round((s.admitted / s.total) * 100)}%</td></tr>)}
      </tbody></table></div></div>}
      {lead && <Enquiry key={lead.id} lead={lead} me={me} people={people.data} onChange={changed} onClose={() => setChosen(null)} />}
    </>
  );
}

const MARK = { present: "Present", absent: "Absent", late: "Late", excused: "Excused" };

export function Attendance({ me }) {
  const teacher = me.user.role === "teacher";
  const [day, setDay] = useState(me.today);
  const students = useLoad("/students?view=names");
  const marks = useLoad(`/attendance?view=full&date=${day}`);
  const [cls, setCls] = useState("");
  const [changes, setChanges] = useState({});
  const [reason, setReason] = useState("");
  const [tell, setTell] = useState(null);
  const { run, busy, notice } = useAction();
  if (!students.data || !marks.data) return <Loading error={students.error || marks.error} />;
  const active = students.data.filter((s) => s.active);
  const classes = [...new Set(active.map(classOf))].sort(byClass);
  const current = cls || classes[0];
  const group = active.filter((s) => classOf(s) === current);
  const saved = Object.fromEntries(marks.data.marks.map((m) => [m.student_id, m.status]));
  const mark = (id) => changes[id] ?? saved[id] ?? (marks.data.onLeave.includes(id) ? "excused" : "present");
  const correcting = group.some((s) => saved[s.id] && mark(s.id) !== saved[s.id]);
  const done = group.length > 0 && group.every((s) => saved[s.id]);
  return (
    <>
      <h2>Attendance · {nice(day)}</h2>
      <div className="card">
        {!teacher && <label>Date<input type="date" value={day} max={me.today} onChange={(e) => { if (e.target.value) { setDay(e.target.value); setChanges({}); } }} /></label>}
        {classes.length > 6
          ? <label>Class<select value={current} onChange={(e) => setCls(e.target.value)}>{classes.map((c) => <option key={c} value={c}>Class {c}</option>)}</select></label>
          : <div className="row">{classes.map((c) => <button key={c} className={`btn sm ${c === current ? "" : "alt"}`} onClick={() => setCls(c)}>Class {c}</button>)}</div>}
        {!classes.length && <p className="mut">No students to mark yet.</p>}
        <p className="mut">{done ? "Already saved. Changing a mark needs a reason." : "Everyone starts as present. Change only the others."}</p>
        {group.map((s) => <div className="row between item" key={s.id}><span><b>{s.name}</b>{marks.data.onLeave.includes(s.id) && <span className="tag amb"> on leave</span>}</span>
          <span className="seg" role="group" aria-label={`Attendance for ${s.name}`}>{Object.entries(MARK).map(([k, v]) =>
            <button type="button" key={k} className={mark(s.id) === k ? `on ${k}` : ""} aria-pressed={mark(s.id) === k} onClick={() => setChanges({ ...changes, [s.id]: k })}>{v}</button>)}</span></div>)}
        <div className="savebar">
        {group.length > 0 && <p><b>{group.filter((s) => mark(s.id) === "present").length}</b> present · <b>{group.filter((s) => mark(s.id) === "absent").length}</b> absent · {group.length} in class</p>}
        {correcting && <label>Why is it being changed?<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
        {notice}
        {group.length > 0 && <p><button className="btn" disabled={busy || (correcting && !reason.trim())} onClick={() => run(async () => {
          await api("/attendance", { method: "POST", body: { date: day, reason, records: Object.fromEntries(group.map((s) => [s.id, mark(s.id)])) } });
          await marks.reload();
          setChanges({}); setReason("");
          const absent = group.filter((s) => mark(s.id) === "absent").map((s) => s.id);
          if (absent.length && me.can.message && day === me.today) setTell(absent);
          return `Saved for Class ${current}. ${absent.length} absent.`;
        })}>Save attendance</button></p>}
        </div>
      </div>
      {tell && <Approval kind="absent" ids={tell} title="Tell parents of absent students" onClose={() => setTell(null)} />}
    </>
  );
}

const LEAVE = { pending: "Waiting", approved: "Approved", rejected: "Refused", clarify: "More details asked" };

export function Leave({ me }) {
  const { data, error, reload } = useLoad("/leave");
  const students = useLoad("/students?view=names");
  const [note, setNote] = useState({});
  const { run, busy, notice } = useAction();
  if (!data || !students.data) return <Loading error={error || students.error} />;
  const decide = (id, status) => run(async () => { await api(`/leave/${id}/decide`, { method: "POST", body: { status, note: note[id] || "" } }); await reload(); });
  return (
    <>
      <h2>Leave requests</h2>
      <div className="card"><h3>Record a parent's request</h3>
        <Form button="Add request" onSubmit={async (f) => { await api("/leave", { method: "POST", body: f }); await reload(); return "Added."; }}>
          <div className="form"><Field label="Student" name="student_id" options={students.data.filter((s) => s.active).map((s) => [s.id, `${s.name} (${classOf(s)})`])} />
            <Field label="From" name="from_date" type="date" defaultValue={me.today} required /><Field label="To" name="to_date" type="date" defaultValue={me.today} required />
            <Field label="Reason" name="reason" required /></div>
        </Form></div>
      {notice}
      {data.map((r) => <div className="card" key={r.id}>
        <div className="row between"><b>{r.name} · Class {classOf(r)}</b><span className={`tag ${r.status === "rejected" ? "red" : r.status === "approved" ? "" : "amb"}`}>{LEAVE[r.status]}</span></div>
        <div>{r.by_parent && <span className="tag">From the parent app</span>} {nice(r.from_date)}{r.to_date !== r.from_date && ` to ${nice(r.to_date)}`} · {r.reason}</div>
        {r.decision_note && <div className="mut">{r.decision_note}{r.decided_by && ` · ${r.decided_by}`}</div>}
        {me.can.leave && (r.status === "pending" || r.status === "clarify") && <div className="row">
          <input aria-label="Note" placeholder="Note (needed to ask for details)" value={note[r.id] || ""} onChange={(e) => setNote({ ...note, [r.id]: e.target.value })} />
          <button className="btn sm" disabled={busy} onClick={() => decide(r.id, "approved")}>Approve</button>
          <button className="btn sm alt" disabled={busy} onClick={() => decide(r.id, "rejected")}>Refuse</button>
          <button className="btn sm alt" disabled={busy} onClick={() => decide(r.id, "clarify")}>Ask for details</button></div>}
      </div>)}
      {!data.length && <p className="mut">No leave requests.</p>}
    </>
  );
}

export function Notices({ me }) {
  const { data, error, reload } = useLoad("/notices");
  const students = useLoad("/students?view=names");
  const [send, setSend] = useState(null);
  const { run, notice } = useAction();
  if (!data || !students.data) return <Loading error={error || students.error} />;
  return (
    <>
      <h2>Notices</h2>
      {me.can.message && <div className="card"><h3>New notice</h3><p className="mut">Parents see it on their statement page. You can also send it on WhatsApp.</p>
        <Form button="Publish" onSubmit={async (f) => { await api("/notices", { method: "POST", body: f }); await reload(); return "Published."; }}>
          <Field label="Title" name="title" required />
          <label>Notice<textarea name="body" rows="3" required /></label>
          <div className="form"><Field label="Classes (empty means everyone; for example 5-A, 6)" name="audience" /><Field label="Show until" name="expires_on" type="date" min={me.today} /></div>
        </Form></div>}
      {notice}
      {data.map((n) => <div className="card" key={n.id}>
        <div className="row between"><b>{n.title}</b><span className="tag">{n.audience || "Everyone"}</span></div>
        <div className="pre">{n.body}</div>
        {n.expires_on && <div className="mut">Shown until {nice(n.expires_on)}</div>}
        {me.can.message && <div className="row"><button className="btn sm" disabled={!students.data.length} onClick={() => setSend(n.id)}>Send on WhatsApp…</button>
          <button className="btn sm alt" onClick={() => run(async () => { await api(`/notices/${n.id}/withdraw`, { method: "POST" }); await reload(); })}>Withdraw</button></div>}
      </div>)}
      {!data.length && <p className="mut">No notices.</p>}
      {send && <Approval kind="notice" extra={{ notice_id: send }} ids={students.data.filter((s) => s.active).map((s) => s.id)} title="Send notice" onClose={() => setSend(null)} />}
    </>
  );
}

export function Reports({ me }) {
  const [range, setRange] = useState({ from: `${me.today.slice(0, 7)}-01`, to: me.today });
  const { data: d, error } = useLoad(`/reports/fees?from=${range.from}&to=${range.to}`);
  const set = (key) => (e) => { if (e.target.value) setRange({ ...range, [key]: e.target.value }); };
  if (!d) return <Loading error={error} />;
  return (
    <>
      <h2>Fee reports</h2>
      <div className="card"><h3>Billed by fee head</h3><div className="wrap"><table><tbody>
        <tr><th>Fee</th><th>Billed</th><th>Waived</th></tr>
        {d.heads.map((h) => <tr key={h.name}><td>{h.name}</td><td>{rs(h.billed)}</td><td>{rs(h.waived)}</td></tr>)}
      </tbody></table></div></div>
      <div className="card"><h3>Money received: {rs(d.collected.reduce((t, x) => t + x.total, 0))}</h3>
        <div className="form"><label>From<input type="date" value={range.from} onChange={set("from")} /></label><label>To<input type="date" value={range.to} onChange={set("to")} /></label></div>
        <div className="wrap"><table><tbody>
          <tr><th>Date</th><th>Mode</th><th>Amount</th></tr>
          {d.collected.map((c) => <tr key={c.date + c.mode}><td>{nice(c.date)}</td><td>{c.mode}</td><td>{rs(c.total)}</td></tr>)}
        </tbody></table></div></div>
    </>
  );
}
