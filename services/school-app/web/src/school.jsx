import { useState } from "react";
import { readSheet } from "read-excel-file/browser";
import { api, useLoad, useAction, useShown, Form, Field, Modal, Loading, rs, nice, byClass, classOf, waLink } from "./lib.jsx";
import { StudentAccount } from "./fees.jsx";

const STUDENT_STATUS = [["active", "Studying here"], ["applicant", "Applicant"], ["transferred", "Transferred"], ["withdrawn", "Left"], ["alumni", "Passed out"]];

const studentForm = (s = {}) => (
  <div className="form">
    <Field label="Student name" name="name" defaultValue={s.name} required />
    <Field label="Class" name="cls" defaultValue={s.cls} required />
    <Field label="Section" name="section" defaultValue={s.section} />
    <Field label="Parent name" name="parent" defaultValue={s.parent} required />
    <Field label="Parent's WhatsApp number" name="phone" defaultValue={s.phone} inputMode="tel" />
    <Field label="Emergency phone" name="emergency_phone" defaultValue={s.emergency_phone} inputMode="tel" />
    <Field label="Parent's email (optional)" name="email" type="email" defaultValue={s.email} />
    <Field label="Date of birth" name="dob" type="date" defaultValue={s.dob} />
    <Field label="Date of admission" name="admitted_on" type="date" defaultValue={s.admitted_on} />
    <Field label="Admission no." name="admission_no" defaultValue={s.admission_no} placeholder="Empty: next number, if set in Settings" />
    <Field label="Fee discount %" name="discount_percent" type="number" min="0" max="100" defaultValue={s.discount_percent ?? 0} />
    <Field label="Medical notes (allergies, conditions)" name="medical" defaultValue={s.medical} maxLength="300" />
  </div>
);
const studentBody = (f) => ({ ...f, discount_percent: Number(f.discount_percent || 0) });

const COLUMNS = { name: /^(?!.*(phone|mobile|whatsapp|contact))(student|name)/i, cls: /^class/i, section: /^(section|sec)/i, parent: /^(?!.*(phone|mobile|whatsapp|contact))(parent|father|mother|guardian)/i, emergency_phone: /emergency/i,
  phone: /(phone|mobile|whatsapp|contact)/i, email: /e-?mail/i, dob: /^(dob|date of birth)/i, admitted_on: /(admission date|date of admission|admitted on)/i, admission_no: /^(admission|adm)(?!.*date)/i, discount_percent: /discount/i, medical: /(medical|allerg|health)/i,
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
    <div>
      <p className="mut">Headings in the first row: Student name, Class, Parent name. Optional: Section, Phone, Emergency phone, Date of birth (YYYY-MM-DD), Admission no, Admission date, Discount, Medical notes, Pending fee, Due date.</p>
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

export function Students({ me, sub }) {
  const { data, error, reload } = useLoad("/students");
  // Coming from a warning on Home, the address names one student, and their record opens straight away.
  const [open, setOpen] = useState(/^\d+$/.test(sub || "") ? Number(sub) : null);
  const [edit, setEdit] = useState(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(sub === "add");
  const [importing, setImporting] = useState(false);
  const list = (data || []).filter((s) => `${s.name} ${s.parent} ${classOf(s)} ${s.phone} ${s.admission_no}`.toLowerCase().includes(query.toLowerCase()));
  const [shown, more] = useShown(list, query);
  if (!data) return <Loading error={error} />;
  const stopAdding = () => { setAdding(false); history.replaceState(null, "", "#/Students"); };
  return (
    <>
      <div className="row between"><h2>Students ({data.length})</h2>
        <div className="row">
          <button className="btn" onClick={() => setAdding(true)}>Add a student</button>
          {me.can.import && <button className="btn alt" onClick={() => setImporting(true)}>Import from Excel</button>}
        </div></div>
      <div className="card">
        <label>Search<input value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Name</th><th>Class</th><th>Parent</th><th>Phone</th><th>Pending</th><th></th></tr>
          {shown.map((s) => <tr key={s.id}><td><b>{s.name}</b>{s.status !== "active" && <span className="tag amb"> {STUDENT_STATUS.find((x) => x[0] === s.status)?.[1]}</span>}</td><td data-label="Class">{classOf(s)}</td><td data-label="Parent">{s.parent}</td><td data-label="Phone">{s.phone}</td><td data-label="Pending">{rs(s.balance)}</td>
            <td><button className="btn sm alt" onClick={() => setOpen(s.id)}>Open</button> <button className="btn sm alt" onClick={() => setEdit(s)}>Edit</button></td></tr>)}
        </tbody></table></div>
        {more}
        {!list.length && <p className="mut">{data.length ? "No student matches this." : "No students yet. Press Add a student."}</p>}
      </div>
      {edit && <Modal title={`Edit ${edit.name}`} onClose={() => setEdit(null)}>
        <Form key={edit.id} button="Save changes" reset={false} onSubmit={async (f) => { await api(`/students/${edit.id}`, { method: "PUT", body: studentBody(f) }); await reload(); return "Saved."; }}>
          {studentForm(edit)}
          <Field label="Status" name="status" options={STUDENT_STATUS} defaultValue={edit.status} />
        </Form></Modal>}
      {adding && <Modal title="Add a student" onClose={stopAdding}>
        <Form button="Add student" onSubmit={async (f) => { await api("/students", { method: "POST", body: studentBody(f) }); await reload(); return "Added."; }}>{studentForm()}</Form></Modal>}
      {importing && <Modal title="Import from Excel" onClose={() => setImporting(false)}><Import onDone={reload} /></Modal>}
      {open && <StudentAccount id={open} me={me} onClose={() => { setOpen(null); history.replaceState(null, "", "#/Students"); reload(); }} />}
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
        {data.filter((s) => classOf(s) === c).map((s) => <tr key={s.id}><td>{s.name}{s.medical && <div className="mut"><span className="tag amb">Medical</span> {s.medical}</div>}</td><td>{s.admission_no}</td><td>{s.parent}</td></tr>)}
      </tbody></table></div></div>)}
    </>
  );
}

/* Where a message is on its way: written, waiting, sent, delivered, read, or stopped. */
const stage = (m) => (m.status === "failed" ? ["red", "Failed"] : m.status === "skipped" ? ["amb", "Not sent"]
  : m.status === "queued" ? ["amb", m.attempts ? "Will try again" : "Waiting to send"] : m.status === "ready" ? ["amb", "To send"]
    : m.read_at ? ["", "Read"] : m.delivered_at ? ["", "Delivered"] : ["", "Sent"]);
const at = (iso) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function Messages({ me }) {
  const { data, error, reload } = useLoad("/messages");
  const { run, busy, notice } = useAction();
  if (!data) return <Loading error={error} />;
  const cloud = me.whatsapp === "cloud";
  const waiting = data.filter((m) => m.status === "queued").length;
  return (
    <>
      <div className="row between"><h2>Messages</h2>
        <div className="row">
          {cloud && waiting > 0 && <button className="btn" disabled={busy} onClick={() => run(async () => {
            const r = await api("/messages/send-waiting", { method: "POST" });
            await reload();
            return `Sent ${r.sent}. ${r.failed ? `${r.failed} failed. ` : ""}${r.retry ? `${r.retry} will be tried again. ` : ""}`;
          })}>Send {waiting} waiting now</button>}
          <button className="btn alt" onClick={reload}>Refresh</button>
        </div></div>
      {!cloud && <p className="mut">Press Send to open WhatsApp with the message ready, then press send there. It is marked sent when you open it.</p>}
      {cloud && <p className="mut">Messages go out by themselves through your connected channels, between 8 in the morning and 8 at night. Receipts go at any time.</p>}
      {notice}
      {data.map((m) => { const [tone, label] = stage(m); return (
        <div className="card" key={m.id}>
          <div className="row between"><b>{m.recipient} · {m.phone || m.email}</b><span className={`tag ${tone}`}>{m.kind.replace("_", " ")} · {label}</span></div>
          <div className="pre">{m.body}</div>
          {m.status === "sent" && m.sent_at && <div className="mut">Sent {m.channel && `by ${{ whatsapp: "WhatsApp", sms: "SMS", email: "email" }[m.channel]} `}{at(m.sent_at)}{m.delivered_at && ` · delivered ${at(m.delivered_at)}`}{m.read_at && ` · read ${at(m.read_at)}`}</div>}
          {m.error && <p className={m.status === "failed" ? "err" : "mut"}>{m.error}{m.status === "queued" && m.attempts > 0 && ` Try ${m.attempts} of 4.`}</p>}
          {m.status === "ready" && <a className="btn sm" href={waLink(m.phone, m.body)} target="_blank" rel="noreferrer" onClick={() => run(async () => { await api(`/messages/${m.id}/sent`, { method: "POST" }); await reload(); })}>Send on WhatsApp</a>}
          {m.status === "failed" && cloud && <button className="btn sm" disabled={busy} onClick={() => run(async () => { await api(`/messages/${m.id}/retry`, { method: "POST" }); await reload(); })}>Try again</button>}
        </div>); })}
      {!data.length && <p className="mut">No messages yet.</p>}
    </>
  );
}

const ROLE = { owner: "Owner", principal: "Principal", staff: "Office staff", teacher: "Teacher" };
export const ACTIONS = { "student.created": "Added a student", "student.updated": "Changed a student", "students.imported": "Imported students", "guardian.added": "Added a guardian",
  "guardian.verified": "Checked a guardian", "attendance.saved": "Saved attendance", "payment.recorded": "Recorded a payment", "payment.cancelled": "Cancelled a receipt",
  "messages.approved": "Approved messages", "fee.saved": "Saved a fee", "fee.removed": "Removed a fee", "fee.billed": "Billed a fee", "enquiry.updated": "Updated an enquiry",
  "school.updated": "Changed school details", "class.added": "Added a class", "user.added": "Added a login", "user.removed": "Removed a login",
  "user.classes_changed": "Changed a teacher's classes", "report.exported": "Downloaded a report", "enquiry.added": "Added an enquiry", "attendance.corrected": "Corrected attendance",
  "leave.requested": "Added a leave request", "leave.decided": "Decided a leave request", "fee.charged": "Added a charge", "fee.waived": "Waived a fee",
  "notice.published": "Published a notice", "notice.withdrawn": "Withdrew a notice", "parent.invited": "Gave a parent a login code", "parent.access_removed": "Stopped a parent's access",
  "homework.published": "Set homework", "homework.withdrawn": "Withdrew homework", "exam.created": "Created an exam", "marks.entered": "Entered marks", "marks.corrected": "Corrected published marks", "results.published": "Published results", "subjects.assigned": "Gave a subject to a teacher", "subjects.removed": "Removed a subject teacher", "result.rule_changed": "Changed the result rule", "exam.type_changed": "Changed an exam type", "exam.scheduled": "Made a date sheet", "password.changed": "Changed their own password", "password.reset": "Gave a temporary password", "user.restored": "Restored a login", "automation.changed": "Switched an automation", "user.phone_changed": "Changed a staff phone number", "channel.connected": "Connected a sending channel", "channel.disconnected": "Disconnected a sending channel", "platform.allowance_changed": "Changed a school's message allowance", "students.promoted": "Moved classes up for the new year", "class.seats_changed": "Changed the seats in a class",
  "certificate.issued": "Issued a certificate", "route.saved": "Saved a transport route", "route.billed": "Billed a transport route", "student.route_changed": "Changed a student's transport route",
  "file.added": "Added a file", "file.removed": "Removed a file", "notice.urgent": "Sent an urgent notice", "user.profile_changed": "Changed a staff phone or qualification",
  "support.opened": "Opened this school in support view (look only)", "support.owner_password": "Gave the owner a temporary password", "support.paused": "Paused this school's account", "support.resumed": "Resumed this school's account" };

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

/* The next class up: 5 goes to 6, Nursery to LKG, LKG to UKG, UKG to 1. Anything else is left for the person to fill in. */
const nextClass = (cls, top) => (/^\d+$/.test(cls) ? (Number(cls) >= top ? "" : String(Number(cls) + 1)) : { nursery: "LKG", lkg: "UKG", ukg: "1", kg: "1", "pre-primary": "1" }[cls.toLowerCase()] ?? cls);

/* Moves every class up at the start of a new academic year. Nothing changes until the check has been seen. */
function NewYear({ classes, year, onDone }) {
  const names = [...new Set(classes.filter((c) => c.students > 0).map((c) => c.cls))].sort(byClass);
  const top = Math.max(0, ...names.filter((c) => /^\d+$/.test(c)).map(Number));
  const [moves, setMoves] = useState(() => Object.fromEntries(names.map((c) => [c, nextClass(c, top)])));
  const [next, setNext] = useState("");
  const [preview, setPreview] = useState(null);
  const { run, busy, notice } = useAction();
  if (!names.length) return null;
  const send = (dryRun) => api("/students/promote", { method: "POST", body: { moves, year: next, dryRun } });
  return (
    <div className="card"><h3>New academic year</h3>
      <p className="mut">Moves every student up one class in a single step. Fees, marks and attendance stay with each student. A class that moves to nothing has finished school: its students become "Passed out".</p>
      <div className="form">{names.map((c) => <label key={c}>Class {c} moves to<input value={moves[c]} placeholder="Nothing: passed out" onChange={(e) => { setMoves({ ...moves, [c]: e.target.value }); setPreview(null); }} /></label>)}
        <label>New academic year<input value={next} placeholder={year ? `Now ${year}` : "2027-28"} onChange={(e) => setNext(e.target.value)} /></label></div>
      {notice}
      {!preview && <button className="btn alt" disabled={busy} onClick={() => run(async () => { setPreview((await send(true)).moves); })}>Check before moving</button>}
      {preview && <div className="card note amb">
        {preview.sort((a, b) => byClass(a.from, b.from)).map((m) => <p key={m.from}><b>{m.students}</b> student(s) in Class {m.from} {m.to === m.from ? "stay where they are" : m.to ? `move to Class ${m.to}` : "finish school (Passed out)"}.</p>)}
        <p className="mut">A child who is repeating a year: move everyone, then change that child's class back in Students.</p>
        <div className="row"><button className="btn" disabled={busy} onClick={() => { if (confirm("Move every class now? This cannot be undone in one step.")) run(async () => { await send(false); setPreview(null); await onDone(); return "Done. Every class has moved."; }); }}>Move {preview.reduce((t, m) => t + m.students, 0)} students now</button>
          <button className="btn alt" onClick={() => setPreview(null)}>Cancel</button></div></div>}
    </div>
  );
}

function Structure({ me, onChange }) {
  const { data, error, reload } = useLoad("/structure");
  if (!data) return <Loading error={error} />;
  return (
    <>
      <div className="card"><h3>Classes, sections and seats</h3>
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Class</th><th>Students</th><th>Seats</th><th></th></tr>
          {data.classes.map((c) => { const full = c.capacity > 0 && c.students >= c.capacity; return (
            <tr key={classOf(c)}><td><b>Class {classOf(c)}</b></td><td data-label="Students">{c.students}</td>
              <td data-label="Seats">{c.capacity ? <span className={`tag ${full ? "red" : ""}`}>{full ? "Full" : `${c.capacity - c.students} free`} · {c.capacity} seats</span> : <span className="mut">Not set</span>}</td>
              <td className="inline-form"><Form button="Save" reset={false} onSubmit={async (f) => { await api("/classes/capacity", { method: "PUT", body: { cls: c.cls, section: c.section, capacity: Number(f.capacity || 0) } }); await reload(); return "Saved."; }}>
                <input aria-label={`Seats in class ${classOf(c)}`} name="capacity" type="number" min="0" max="5000" inputMode="numeric" defaultValue={c.capacity || ""} placeholder="Seats" /></Form></td></tr>); })}
        </tbody></table></div>
        <Form button="Add class" onSubmit={async (f) => { await api("/classes", { method: "POST", body: { ...f, capacity: Number(f.capacity || 0) } }); await reload(); return "Added."; }}>
          <div className="form"><Field label="Class" name="cls" required /><Field label="Sections (for example A, B)" name="sections" /><Field label="Seats in each section (optional)" name="capacity" type="number" min="0" max="5000" /></div>
        </Form></div>
      <NewYear classes={data.classes} year={me.school.academic_year} onDone={async () => { await reload(); await onChange(); }} />
      <div className="card"><h3>Subjects</h3>
        <div className="row">{data.subjects.map((s) => <span className="tag" key={s.id}>{s.name}</span>)}</div>
        <Form button="Add subject" onSubmit={async (f) => { await api("/subjects", { method: "POST", body: f }); await reload(); return "Added."; }}><Field label="Subject" name="name" required /></Form></div>
    </>
  );
}

/* Each login is one line that wraps on a small screen: who they are on the left, what you can do on the right.
   Classes, WhatsApp number and qualification are changed in one small form, saved with one button. */
function Staff({ me }) {
  const users = useLoad("/users");
  const { run, busy, notice } = useAction();
  const [given, setGiven] = useState(null);
  const [role, setRole] = useState("teacher");
  const [edit, setEdit] = useState(null);
  const list = users.data || [];
  const removed = list.filter((u) => !u.active);
  const about = (u) => [u.email, u.role === "teacher" && (u.classes ? `Classes ${u.classes}` : "No classes yet"), u.phone, u.qualification].filter(Boolean).join(" · ");
  const act = (path) => run(async () => { await api(path, { method: "POST" }); await users.reload(); });
  return (
    <div className="card"><h3>Staff logins</h3>
      <p className="mut">Teachers see only their classes. Office staff handle students, fees received, enquiries and attendance. A principal can also import, message parents and see activity. Only you change fees and logins.</p>
      {notice}
      {!users.data && <Loading error={users.error} />}
      {list.filter((u) => u.active).map((u) => <div className="row between item person" key={u.id}>
        <div><b>{u.name}</b><span className="tag">{ROLE[u.role]}</span><div className="mut">{about(u)}</div></div>
        <div className="row">
          <button className="btn sm alt" onClick={() => setEdit(u)}>Edit</button>
          {u.id !== me.user.id && <button className="btn sm alt" disabled={busy} onClick={() => run(async () => { setGiven({ name: u.name, ...(await api(`/users/${u.id}/reset-password`, { method: "POST" })) }); })}>New password</button>}
          {u.role !== "owner" && <button className="btn sm alt" disabled={busy} onClick={() => act(`/users/${u.id}/disable`)}>Remove</button>}
        </div></div>)}
      {removed.length > 0 && <details><summary>Removed logins ({removed.length})</summary>
        {removed.map((u) => <div className="row between item person" key={u.id}>
          <div><b>{u.name}</b><span className="tag off">{ROLE[u.role]}</span><div className="mut">{u.email}</div></div>
          <button className="btn sm alt" disabled={busy} onClick={() => act(`/users/${u.id}/enable`)}>Restore</button></div>)}</details>}
      {edit && <Modal title={`Edit ${edit.name}`} onClose={() => setEdit(null)}>
        <Form button="Save" reset={false} onSubmit={async (f) => {
          if (edit.role === "teacher") await api(`/users/${edit.id}/classes`, { method: "PUT", body: { classes: f.classes } });
          await api(`/users/${edit.id}/profile`, { method: "PUT", body: { phone: f.phone, qualification: f.qualification } });
          await users.reload(); return "Saved."; }}>
          <div className="form">
            {edit.role === "teacher" && <Field label="Classes (for example 5-A, 6)" name="classes" defaultValue={edit.classes} />}
            <Field label="WhatsApp number (for nudges)" name="phone" inputMode="tel" defaultValue={edit.phone} />
            <Field label="Qualification" name="qualification" defaultValue={edit.qualification} placeholder="B.Ed, M.Sc" maxLength="120" /></div>
        </Form></Modal>}
      {given && <Modal title={`New password for ${given.name}`} onClose={() => setGiven(null)}>
        <p>Temporary password:</p><p className="num" style={{ userSelect: "all" }}>{given.password}</p>
        <p>Tell {given.name} in person or by phone. They will be asked to choose their own password when they sign in.</p>
        <p className="mut">It is shown only this once. Their old password no longer works, and they have been signed out everywhere.</p></Modal>}
      <h3 className="sub">Add a login</h3>
      <Form button="Add login" onSubmit={async (f) => { await api("/users", { method: "POST", body: f }); await users.reload(); return "Added."; }}>
        <div className="form"><Field label="Name" name="name" required /><Field label="Email" name="email" type="email" required /><Field label="Password (8+ characters)" name="password" type="password" minLength="8" autoComplete="new-password" required />
          <Field label="WhatsApp number (for nudges)" name="phone" inputMode="tel" /><Field label="Qualification (optional)" name="qualification" placeholder="B.Ed, M.Sc" />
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
            <Field label="Teachers must save attendance by" name="attendance_cutoff" type="time" defaultValue={me.school.attendance_cutoff} />
            <Field label="Grades (name:lowest %)" name="grade_scale" defaultValue={me.school.grade_scale} />
            <Field label="Admission number starts with (empty: type each one)" name="admission_prefix" defaultValue={me.school.admission_prefix} placeholder="GV/2027/" maxLength="20" />
            <Field label="Next admission number" name="admission_next" type="number" min="1" defaultValue={me.school.admission_next} />
            <Field label="Sibling discount % (for a second child onwards)" name="sibling_discount" type="number" min="0" max="100" defaultValue={me.school.sibling_discount} />
            <Field label="Minimum attendance % (for shortage letters)" name="attendance_minimum" type="number" min="0" max="100" defaultValue={me.school.attendance_minimum} />
            <Field label="Message language" name="lang" defaultValue={me.school.lang} options={[["en", "English"], ["hi", "Hindi"]]} /></div>
        </Form></div>}
      {me.can.structure && <Structure me={me} onChange={onChange} />}
      {me.can.setup && <Staff me={me} />}
    </>
  );
}
