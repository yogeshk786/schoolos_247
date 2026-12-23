import { useState } from "react";
import { readSheet } from "read-excel-file/browser";
import { api, useLoad, useAction, Form, Field, Loading, rs, nice, byClass, classOf, waLink } from "./lib.jsx";
import { StudentAccount, Approval } from "./fees.jsx";

const STUDENT_STATUS = [["active", "Studying here"], ["applicant", "Applicant"], ["transferred", "Transferred"], ["withdrawn", "Left"], ["alumni", "Passed out"]];

const studentForm = (s = {}) => (
  <div className="form">
    <Field label="Student name" name="name" defaultValue={s.name} required />
    <Field label="Class" name="cls" defaultValue={s.cls} required />
    <Field label="Section" name="section" defaultValue={s.section} />
    <Field label="Parent name" name="parent" defaultValue={s.parent} required />
    <Field label="Parent's WhatsApp number" name="phone" defaultValue={s.phone} inputMode="tel" />
    <Field label="Emergency phone" name="emergency_phone" defaultValue={s.emergency_phone} inputMode="tel" />
    <Field label="Date of birth" name="dob" type="date" defaultValue={s.dob} />
    <Field label="Admission no." name="admission_no" defaultValue={s.admission_no} />
    <Field label="Fee discount %" name="discount_percent" type="number" min="0" max="100" defaultValue={s.discount_percent ?? 0} />
  </div>
);
const studentBody = (f) => ({ ...f, discount_percent: Number(f.discount_percent || 0) });

const COLUMNS = { name: /^(student|name)/i, cls: /^class/i, section: /^(section|sec)/i, parent: /^(parent|father|mother|guardian)/i, emergency_phone: /emergency/i,
  phone: /(phone|mobile|whatsapp|contact)/i, dob: /^(dob|date of birth)/i, admission_no: /^(admission|adm)/i, discount_percent: /discount/i,
  opening_due: /(pending|balance|due amount|outstanding)/i, due_date: /^due ?date/i };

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

/* Nothing is written until the preview has been seen and confirmed. */
function Import({ onDone }) {
  const { run, busy, notice } = useAction();
  const [paste, setPaste] = useState("");
  const [preview, setPreview] = useState(null);
  const check = async (table) => {
    const rows = toRows(table);
    setPreview({ rows, ...(await api("/students/import", { method: "POST", body: { rows, dryRun: true } })) });
  };
  return (
    <div className="card"><h3>Import from Excel</h3>
      <p className="mut">Headings in the first row: Student name, Class, Parent name. Optional: Section, Phone, Emergency phone, Date of birth (YYYY-MM-DD), Admission no, Discount, Pending fee, Due date.</p>
      <label>Excel file (.xlsx)<input type="file" accept=".xlsx" disabled={busy} onChange={(e) => { const file = e.target.files[0]; e.target.value = ""; if (file) { setPreview(null); run(async () => check(await readSheet(file))); } }} /></label>
      <label>Or copy the cells in Excel and paste them here<textarea rows="4" value={paste} onChange={(e) => { setPaste(e.target.value); setPreview(null); }} /></label>
      <button className="btn alt" disabled={busy || !paste.trim()} onClick={() => run(() => check(paste.trim().split("\n").map((l) => l.split(l.includes("\t") ? "\t" : ","))))}>Check pasted rows</button>
      {preview && (
        <div className="card">
          <b>{preview.add} to add, {preview.update} to update, {preview.errors.length} with problems.</b>
          {preview.errors.slice(0, 20).map((e) => <div className="err" key={e.row}>Row {e.row}: {e.message}</div>)}
          <div className="wrap"><table><tbody>{preview.sample.map((r) => <tr key={r.row}><td>Row {r.row}</td><td>{r.name}</td><td>{classOf(r)}</td><td>{r.parent}</td><td>{r.action}</td></tr>)}</tbody></table></div>
          {preview.errors.length ? <p className="mut">Correct these rows and check again. Nothing has been imported.</p>
            : <button className="btn" disabled={busy} onClick={() => run(async () => {
              const r = await api("/students/import", { method: "POST", body: { rows: preview.rows } });
              setPreview(null); setPaste(""); await onDone();
              return `Added ${r.added}, updated ${r.updated}.`;
            })}>Import {preview.add + preview.update} students</button>}
        </div>
      )}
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
  const list = data.filter((s) => `${s.name} ${s.parent} ${classOf(s)} ${s.phone} ${s.admission_no}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <>
      <h2>Students ({data.length})</h2>
      <div className="card">
        <label>Search<input value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        <div className="wrap"><table><tbody>
          <tr><th>Name</th><th>Class</th><th>Parent</th><th>Phone</th><th>Pending</th><th></th></tr>
          {list.map((s) => <tr key={s.id}><td><b>{s.name}</b>{s.status !== "active" && <span className="tag amb"> {STUDENT_STATUS.find((x) => x[0] === s.status)?.[1]}</span>}</td><td>{classOf(s)}</td><td>{s.parent}</td><td>{s.phone}</td><td>{rs(s.balance)}</td>
            <td><button className="btn sm alt" onClick={() => setOpen(s.id)}>Open</button> <button className="btn sm alt" onClick={() => setEdit(s)}>Edit</button></td></tr>)}
        </tbody></table></div>
      </div>
      {edit && <div className="card"><div className="row between"><h3>Edit {edit.name}</h3><button className="btn sm alt" onClick={() => setEdit(null)}>Close</button></div>
        <Form key={edit.id} button="Save changes" reset={false} onSubmit={async (f) => { await api(`/students/${edit.id}`, { method: "PUT", body: studentBody(f) }); await reload(); return "Saved."; }}>
          {studentForm(edit)}
          <Field label="Status" name="status" options={STUDENT_STATUS} defaultValue={edit.status} />
        </Form></div>}
      <div className="card"><h3>Add a student</h3>
        <Form button="Add student" onSubmit={async (f) => { await api("/students", { method: "POST", body: studentBody(f) }); await reload(); return "Added."; }}>{studentForm()}</Form></div>
      {me.can.import && <Import onDone={reload} />}
      {open && <StudentAccount id={open} me={me} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

export function MyClasses() {
  const { data, error } = useLoad("/students");
  if (!data) return <Loading error={error} />;
  const classes = [...new Set(data.map(classOf))].sort(byClass);
  return (
    <>
      <h2>My classes</h2>
      {!classes.length && <p className="mut">No class is assigned to you yet. Ask the school owner to add one.</p>}
      {classes.map((c) => <div className="card" key={c}><h3>Class {c}</h3><div className="wrap"><table><tbody>
        {data.filter((s) => classOf(s) === c).map((s) => <tr key={s.id}><td>{s.name}</td><td>{s.admission_no}</td><td>{s.parent}</td></tr>)}
      </tbody></table></div></div>)}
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
          <td>{me.can.message && l.phone && <button className="btn sm alt" onClick={() => setFollow(l.id)}>WhatsApp</button>}</td></tr>)}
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
  const classes = [...new Set(active.map(classOf))].sort(byClass);
  const current = cls || classes[0];
  const group = active.filter((s) => classOf(s) === current);
  const saved = Object.fromEntries(marks.data.map((m) => [m.student_id, m.present]));
  const present = (id) => changes[id] ?? saved[id] ?? true;
  return (
    <>
      <h2>Attendance · {nice(me.today)}</h2>
      <div className="card">
        <div className="row">{classes.map((c) => <button key={c} className={`btn sm ${c === current ? "" : "alt"}`} onClick={() => setCls(c)}>Class {c}</button>)}</div>
        {!classes.length && <p className="mut">No students to mark yet.</p>}
        <p className="mut">Everyone starts as present. Tap only the absent students.</p>
        <table><tbody>{group.map((s) => <tr key={s.id}><td>{s.name}</td><td><button className={`btn sm ${present(s.id) ? "alt" : ""}`} onClick={() => setChanges({ ...changes, [s.id]: !present(s.id) })}>{present(s.id) ? "Present" : "Absent"}</button></td></tr>)}</tbody></table>
        {notice}
        {group.length > 0 && <p><button className="btn" disabled={busy} onClick={() => run(async () => {
          await api("/attendance", { method: "POST", body: { records: Object.fromEntries(group.map((s) => [s.id, present(s.id)])) } });
          await marks.reload();
          const absent = group.filter((s) => !present(s.id)).map((s) => s.id);
          if (absent.length && me.can.message) setTell(absent);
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

const ROLE = { owner: "Owner", principal: "Principal", staff: "Office staff", teacher: "Teacher" };
const ACTIONS = { "student.created": "Added a student", "student.updated": "Changed a student", "students.imported": "Imported students", "guardian.added": "Added a guardian",
  "guardian.verified": "Checked a guardian", "attendance.saved": "Saved attendance", "payment.recorded": "Recorded a payment", "payment.cancelled": "Cancelled a receipt",
  "messages.approved": "Approved messages", "fee.saved": "Saved a fee", "fee.removed": "Removed a fee", "fee.billed": "Billed a fee", "enquiry.updated": "Updated an enquiry",
  "school.updated": "Changed school details", "class.added": "Added a class", "user.added": "Added a login", "user.removed": "Removed a login",
  "user.classes_changed": "Changed a teacher's classes", "report.exported": "Downloaded a report" };

export function Activity() {
  const { data, error } = useLoad("/audit");
  if (!data) return <Loading error={error} />;
  return (
    <>
      <h2>Activity</h2><p className="mut">The last 200 changes, newest first.</p>
      <div className="card"><div className="wrap"><table><tbody>
        <tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr>
        {data.map((e) => <tr key={e.id}><td>{new Date(e.created_at).toLocaleString("en-IN")}</td><td>{e.who}</td><td>{ACTIONS[e.action] || e.action}</td><td className="detail">{e.detail === "{}" ? "" : e.detail.replace(/[{}"]/g, " ")}</td></tr>)}
      </tbody></table></div>{!data.length && <p className="mut">Nothing yet.</p>}</div>
    </>
  );
}

function Structure() {
  const { data, error, reload } = useLoad("/structure");
  if (!data) return <Loading error={error} />;
  return (
    <>
      <div className="card"><h3>Classes and sections</h3>
        <div className="row">{data.classes.map((c) => <span className="tag" key={classOf(c)}>Class {classOf(c)} · {c.students}</span>)}</div>
        <Form button="Add class" onSubmit={async (f) => { await api("/classes", { method: "POST", body: f }); await reload(); return "Added."; }}>
          <div className="form"><Field label="Class" name="cls" required /><Field label="Sections (for example A, B)" name="sections" /></div>
        </Form></div>
      <div className="card"><h3>Subjects</h3>
        <div className="row">{data.subjects.map((s) => <span className="tag" key={s.id}>{s.name}</span>)}</div>
        <Form button="Add subject" onSubmit={async (f) => { await api("/subjects", { method: "POST", body: f }); await reload(); return "Added."; }}><Field label="Subject" name="name" required /></Form></div>
    </>
  );
}

function Staff() {
  const users = useLoad("/users");
  const { run, notice } = useAction();
  const [role, setRole] = useState("teacher");
  return (
    <div className="card"><h3>Staff logins</h3>
      <p className="mut">Teachers see only their classes. Office staff handle students, fees received, enquiries and attendance. A principal can also import, message parents and see activity. Only you change fees and logins.</p>
      {notice}
      <div className="wrap"><table><tbody>{users.data?.map((u) => <tr key={u.id}><td>{u.name}</td><td>{u.email}</td><td>{ROLE[u.role]}{!u.active && " (removed)"}</td>
        <td>{u.role === "teacher" && u.active && <Form button="Save classes" reset={false} onSubmit={async (f) => { await api(`/users/${u.id}/classes`, { method: "PUT", body: f }); await users.reload(); return "Saved."; }}>
          <input aria-label={`Classes for ${u.name}`} name="classes" defaultValue={u.classes} placeholder="5-A, 6" /></Form>}</td>
        <td>{u.role !== "owner" && u.active && <button className="btn sm alt" onClick={() => run(async () => { await api(`/users/${u.id}/disable`, { method: "POST" }); await users.reload(); })}>Remove</button>}</td></tr>)}</tbody></table></div>
      <Form button="Add login" onSubmit={async (f) => { await api("/users", { method: "POST", body: f }); await users.reload(); return "Added."; }}>
        <div className="form"><Field label="Name" name="name" required /><Field label="Email" name="email" type="email" required /><Field label="Password (8+ characters)" name="password" type="password" minLength="8" autoComplete="new-password" required />
          <Field label="Role" name="role" value={role} onChange={(e) => setRole(e.target.value)} options={["teacher", "staff", "principal"].map((r) => [r, ROLE[r]])} />
          {role === "teacher" && <Field label="Classes (for example 5-A, 6)" name="classes" />}</div>
      </Form></div>
  );
}

export function Settings({ me, onChange }) {
  return (
    <>
      <h2>Settings</h2>
      {me.can.setup && <div className="card"><h3>School</h3>
        <Form button="Save" reset={false} onSubmit={async (f) => { await api("/school", { method: "PUT", body: f }); await onChange(); return "Saved."; }}>
          <div className="form"><Field label="School name" name="name" defaultValue={me.school.name} required /><Field label="Academic year" name="academic_year" defaultValue={me.school.academic_year} placeholder="2026-27" />
            <Field label="Office phone" name="phone" defaultValue={me.school.phone} />
            <Field label="Address" name="address" defaultValue={me.school.address} /><Field label="UPI ID for parents to pay" name="upi_id" defaultValue={me.school.upi_id} placeholder="school@bank" />
            <Field label="Message language" name="lang" defaultValue={me.school.lang} options={[["en", "English"], ["hi", "Hindi"]]} /></div>
        </Form></div>}
      {me.can.structure && <Structure />}
      {me.can.setup && <Staff />}
    </>
  );
}
