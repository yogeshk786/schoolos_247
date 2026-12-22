import { useState } from "react";
import { readSheet } from "read-excel-file/browser";
import { api, useLoad, useAction, Form, Field, Loading, rs, nice, byClass, waLink } from "./lib.jsx";
import { StudentAccount, Approval } from "./fees.jsx";

const studentForm = (s = {}) => (
  <div className="form">
    <Field label="Student name" name="name" defaultValue={s.name} required />
    <Field label="Class" name="cls" defaultValue={s.cls} required />
    <Field label="Parent name" name="parent" defaultValue={s.parent} required />
    <Field label="Parent's WhatsApp number" name="phone" defaultValue={s.phone} inputMode="tel" />
    <Field label="Admission no." name="admission_no" defaultValue={s.admission_no} />
    <Field label="Fee discount %" name="discount_percent" type="number" min="0" max="100" defaultValue={s.discount_percent ?? 0} />
  </div>
);
const studentBody = (f) => ({ ...f, discount_percent: Number(f.discount_percent || 0), active: f.active !== "no" });

const COLUMNS = { name: /^(student|name)/i, cls: /^class/i, parent: /^(parent|father|mother|guardian)/i, phone: /(phone|mobile|whatsapp|contact)/i,
  admission_no: /^(admission|adm)/i, discount_percent: /discount/i, opening_due: /(pending|balance|due amount|outstanding)/i, due_date: /^due ?date/i };

/* Matches spreadsheet columns by their headings, in any order. */
export function toRows(table) {
  const [head = [], ...rest] = table.filter((r) => r.some((c) => c !== null && String(c).trim() !== ""));
  const at = {};
  head.forEach((h, i) => {
    const key = Object.keys(COLUMNS).find((k) => !(k in at) && COLUMNS[k].test(String(h ?? "").trim()));
    if (key) at[key] = i;
  });
  const missing = ["name", "cls", "parent"].filter((k) => !(k in at));
  if (missing.length) throw new Error("The first row needs headings: Student name, Class, Parent name.");
  return rest.map((r) => Object.fromEntries(Object.entries(at).map(([key, i]) => {
    const v = r[i];
    return [key, v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").trim()];
  })));
}

function Import({ onDone }) {
  const { run, busy, notice } = useAction();
  const [paste, setPaste] = useState("");
  const send = async (table) => {
    const r = await api("/students/import", { method: "POST", body: { rows: toRows(table) } });
    await onDone();
    return `Added ${r.added}, updated ${r.updated}.`;
  };
  return (
    <div className="card"><h3>Import from Excel</h3>
      <p className="mut">Headings in the first row: Student name, Class, Parent name, Phone. Optional: Admission no, Discount, Pending fee, Due date.</p>
      <label>Excel file (.xlsx)<input type="file" accept=".xlsx" disabled={busy} onChange={(e) => { const file = e.target.files[0]; e.target.value = ""; if (file) run(async () => send(await readSheet(file))); }} /></label>
      <label>Or copy the cells in Excel and paste them here<textarea rows="4" value={paste} onChange={(e) => setPaste(e.target.value)} /></label>
      <button className="btn alt" disabled={busy || !paste.trim()} onClick={() => run(() => send(paste.trim().split("\n").map((l) => l.split(l.includes("\t") ? "\t" : ","))))}>Import pasted rows</button>
      {notice}
    </div>
  );
}

export function Students({ me }) {
  const { data, error, reload } = useLoad("/students");
  const [open, setOpen] = useState(null);
  const [edit, setEdit] = useState(null);
  const [query, setQuery] = useState("");
  if (!data) return <Loading error={error} />;
  const list = data.filter((s) => `${s.name} ${s.parent} ${s.cls} ${s.phone} ${s.admission_no}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <>
      <h2>Students ({data.length})</h2>
      <div className="card">
        <label>Search<input value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        <div className="wrap"><table><tbody>
          <tr><th>Name</th><th>Class</th><th>Parent</th><th>Phone</th><th>Pending</th><th></th></tr>
          {list.map((s) => <tr key={s.id}><td><b>{s.name}</b>{!s.active && <span className="tag amb"> left</span>}</td><td>{s.cls}</td><td>{s.parent}</td><td>{s.phone}</td><td>{rs(s.balance)}</td>
            <td><button className="btn sm alt" onClick={() => setOpen(s.id)}>Fees</button> <button className="btn sm alt" onClick={() => setEdit(s)}>Edit</button></td></tr>)}
        </tbody></table></div>
      </div>
      {edit && <div className="card"><div className="row between"><h3>Edit {edit.name}</h3><button className="btn sm alt" onClick={() => setEdit(null)}>Close</button></div>
        <Form key={edit.id} button="Save changes" reset={false} onSubmit={async (f) => { await api(`/students/${edit.id}`, { method: "PUT", body: studentBody(f) }); await reload(); return "Saved."; }}>
          {studentForm(edit)}
          <Field label="Still studying here?" name="active" options={[["yes", "Yes"], ["no", "No, has left"]]} defaultValue={edit.active ? "yes" : "no"} />
        </Form></div>}
      <div className="card"><h3>Add a student</h3>
        <Form button="Add student" onSubmit={async (f) => { await api("/students", { method: "POST", body: studentBody(f) }); await reload(); return "Added."; }}>{studentForm()}</Form></div>
      {me.user.role === "owner" && <Import onDone={reload} />}
      {open && <StudentAccount id={open} me={me} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

const STATUS = { new: "New", contacted: "Contacted", visit: "Visit done", admitted: "Admitted", lost: "Not joining" };

export function Admissions({ me }) {
  const { data, error, reload } = useLoad("/leads");
  const [follow, setFollow] = useState(null);
  const { run, notice } = useAction();
  if (!data) return <Loading error={error} />;
  const form = `${location.origin}/enquiry/${me.school.slug}`;
  return (
    <>
      <h2>Admissions</h2>
      <div className="card"><h3>Your public enquiry form</h3><p className="mut">Share this link on WhatsApp, your website or a poster. Enquiries appear below.</p>
        <a className="link" href={form} target="_blank" rel="noreferrer">{form}</a></div>
      <div className="card">{notice}<div className="wrap"><table><tbody>
        <tr><th>Child</th><th>Class</th><th>Parent</th><th>Source</th><th>Date</th><th>Status</th><th></th></tr>
        {data.map((l) => <tr key={l.id}><td><b>{l.child}</b>{l.note && <div className="mut">{l.note}</div>}</td><td>{l.cls}</td><td>{l.parent}<div className="mut">{l.phone}</div></td><td>{l.source}</td><td>{nice(l.created)}</td>
          <td><select value={l.status} disabled={l.status === "admitted"} onChange={(e) => run(async () => {
            await api(`/leads/${l.id}`, { method: "PUT", body: { status: e.target.value } });
            await reload();
            if (e.target.value === "admitted") return "Admitted. The child is now in Students.";
          })}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
          <td>{me.user.role === "owner" && l.phone && <button className="btn sm alt" onClick={() => setFollow(l.id)}>WhatsApp</button>}</td></tr>)}
      </tbody></table></div>{!data.length && <p className="mut">No enquiries yet.</p>}</div>
      <div className="card"><h3>Add a walk-in or phone enquiry</h3>
        <Form button="Add enquiry" onSubmit={async (f) => { await api("/leads", { method: "POST", body: f }); await reload(); return "Added."; }}>
          <div className="form"><Field label="Child's name" name="child" required /><Field label="Class" name="cls" required /><Field label="Parent's name" name="parent" required />
            <Field label="Phone" name="phone" inputMode="tel" /><Field label="Source" name="source" options={["Walk-in", "Phone call", "Parent referral", "Other"]} /><Field label="Note" name="note" /></div>
        </Form></div>
      {follow && <Approval kind="enquiry" ids={[follow]} title="Follow up" onClose={() => setFollow(null)} />}
    </>
  );
}

export function Attendance({ me }) {
  const students = useLoad("/students");
  const marks = useLoad("/attendance");
  const [cls, setCls] = useState("");
  const [changes, setChanges] = useState({});
  const [tell, setTell] = useState(null);
  const { run, busy, notice } = useAction();
  if (!students.data || !marks.data) return <Loading error={students.error || marks.error} />;
  const active = students.data.filter((s) => s.active);
  const classes = [...new Set(active.map((s) => s.cls))].sort(byClass);
  const current = cls || classes[0];
  const group = active.filter((s) => s.cls === current);
  const saved = Object.fromEntries(marks.data.map((m) => [m.student_id, m.present]));
  const present = (id) => changes[id] ?? saved[id] ?? true;
  return (
    <>
      <h2>Attendance · {nice(me.today)}</h2>
      <div className="card">
        <div className="row">{classes.map((c) => <button key={c} className={`btn sm ${c === current ? "" : "alt"}`} onClick={() => setCls(c)}>Class {c}</button>)}</div>
        <p className="mut">Everyone starts as present. Tap only the absent students.</p>
        <table><tbody>{group.map((s) => <tr key={s.id}><td>{s.name}</td><td><button className={`btn sm ${present(s.id) ? "alt" : ""}`} onClick={() => setChanges({ ...changes, [s.id]: !present(s.id) })}>{present(s.id) ? "Present" : "Absent"}</button></td></tr>)}</tbody></table>
        {notice}
        {group.length > 0 && <p><button className="btn" disabled={busy} onClick={() => run(async () => {
          await api("/attendance", { method: "POST", body: { records: Object.fromEntries(group.map((s) => [s.id, present(s.id)])) } });
          await marks.reload();
          const absent = group.filter((s) => !present(s.id)).map((s) => s.id);
          if (absent.length && me.user.role === "owner") setTell(absent);
          return `Saved for Class ${current}. ${absent.length} absent.`;
        })}>Save attendance</button></p>}
      </div>
      {tell && <Approval kind="absent" ids={tell} title="Tell parents of absent students" onClose={() => setTell(null)} />}
    </>
  );
}

export function Messages({ me }) {
  const { data, error, reload } = useLoad("/messages");
  const { run, notice } = useAction();
  if (!data) return <Loading error={error} />;
  return (
    <>
      <div className="row between"><h2>Messages</h2><button className="btn alt" onClick={reload}>Refresh</button></div>
      {me.whatsapp === "link" && <p className="mut">Press Send to open WhatsApp with the message ready, then press send there. It is marked sent when you open it.</p>}
      {notice}
      {data.map((m) => <div className="card" key={m.id}>
        <div className="row between"><b>{m.recipient} · {m.phone}</b><span className={`tag ${m.status === "failed" ? "red" : m.status === "ready" ? "amb" : ""}`}>{m.kind} · {m.status === "ready" ? "to send" : m.status}</span></div>
        <div className="pre">{m.body}</div>
        {m.error && <p className="err">{m.error}</p>}
        {m.status !== "sent" && me.whatsapp === "link" && <a className="btn sm" href={waLink(m.phone, m.body)} target="_blank" rel="noreferrer" onClick={() => run(async () => { await api(`/messages/${m.id}/sent`, { method: "POST" }); await reload(); })}>Send on WhatsApp</a>}
        {m.status === "failed" && me.whatsapp === "cloud" && <button className="btn sm" onClick={() => run(async () => { await api(`/messages/${m.id}/retry`, { method: "POST" }); await reload(); })}>Retry</button>}
      </div>)}
      {!data.length && <p className="mut">No messages yet.</p>}
    </>
  );
}

export function Settings({ me, onChange }) {
  const users = useLoad("/users");
  const { run, notice } = useAction();
  return (
    <>
      <h2>Settings</h2>
      <div className="card"><h3>School</h3>
        <Form button="Save" reset={false} onSubmit={async (f) => { await api("/school", { method: "PUT", body: f }); await onChange(); return "Saved."; }}>
          <div className="form"><Field label="School name" name="name" defaultValue={me.school.name} required /><Field label="Office phone" name="phone" defaultValue={me.school.phone} />
            <Field label="Address" name="address" defaultValue={me.school.address} /><Field label="UPI ID for parents to pay" name="upi_id" defaultValue={me.school.upi_id} placeholder="school@bank" />
            <Field label="Message language" name="lang" defaultValue={me.school.lang} options={[["en", "English"], ["hi", "Hindi"]]} /></div>
        </Form></div>
      <div className="card"><h3>Staff logins</h3><p className="mut">Staff can record payments, students, enquiries and attendance. Only you can send messages or change fees.</p>
        {notice}
        <table><tbody>{users.data?.map((u) => <tr key={u.id}><td>{u.name}</td><td>{u.email}</td><td>{u.role}{!u.active && " (removed)"}</td>
          <td>{u.role === "staff" && u.active && <button className="btn sm alt" onClick={() => run(async () => { await api(`/users/${u.id}/disable`, { method: "POST" }); await users.reload(); })}>Remove</button>}</td></tr>)}</tbody></table>
        <Form button="Add staff login" onSubmit={async (f) => { await api("/users", { method: "POST", body: f }); await users.reload(); return "Added."; }}>
          <div className="form"><Field label="Name" name="name" required /><Field label="Email" name="email" type="email" required /><Field label="Password (8+ characters)" name="password" type="password" minLength="8" autoComplete="new-password" required /></div>
        </Form></div>
    </>
  );
}
