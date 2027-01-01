import { ClassAndSection } from "./pick.jsx";
import { Face } from "./performance.jsx";
import { FeesToCharge, feesIn, chargedText } from "./charge.jsx";
import { useState } from "react";
import { readFile } from "./sheet.js";
import { api, useLoad, useAction, useShown, Form, Field, Modal, Loading, rs, nice, byClass, classOf, waLink, toPhoto, usePhone } from "./lib.jsx";
import { Pills } from "./phone.jsx";
import { StudentAccount } from "./fees.jsx";

const STUDENT_STATUS = [["active", "Studying here"], ["applicant", "Applicant"], ["transferred", "Transferred"], ["withdrawn", "Left"], ["alumni", "Passed out"]];

/* status is what the student will be once saved. Someone taken in just now, whether new or an applicant until now, is charged their class's fees. */
function StudentFields({ s = {}, me, status = "active", children }) {
  const [at, setAt] = useState({ cls: s.cls || "", section: s.section || "" });
  const [joined, setJoined] = useState(s.admitted_on || "");
  const fresh = status === "active" && (!s.id || s.status === "applicant");
  return <>
  <div className="form">
    <Field label="Student name" name="name" defaultValue={s.name} required />
    <ClassAndSection cls={s.cls} section={s.section} required onPick={(cls, section) => setAt({ cls, section })} />
    <Field label="Parent name" name="parent" defaultValue={s.parent} required />
    <Field label="Parent's WhatsApp number" name="phone" defaultValue={s.phone} inputMode="tel" />
    <Field label="Emergency phone" name="emergency_phone" defaultValue={s.emergency_phone} inputMode="tel" />
    <Field label="Parent's email (optional)" name="email" type="email" defaultValue={s.email} />
    <Field label="Date of birth" name="dob" type="date" defaultValue={s.dob} />
    <Field label="Date of admission" name="admitted_on" type="date" value={joined} onChange={(e) => setJoined(e.target.value)} />
    <Field label="Your own register number (optional)" name="admission_no" defaultValue={s.admission_no} />
    <Field label="Fee discount %" name="discount_percent" type="number" min="0" max="100" defaultValue={s.discount_percent ?? 0} />
    <Field label="Medical notes (allergies, conditions)" name="medical" defaultValue={s.medical} maxLength="300" />
    {!s.id && <label>Photo (optional)<input type="file" name="photo" accept="image/*" /></label>}
    {children}
  </div>
  {fresh && <FeesToCharge me={me} cls={at.cls} section={at.section} joined={joined} student={s.id} />}
  </>;
}
const studentBody = ({ photo: _, ...f }) => ({ ...feesIn(f), discount_percent: Number(f.discount_percent || 0) });
function EditStudent({ s, me, onDone }) {
  const [status, setStatus] = useState(s.status);
  return (
    <Form button="Save changes" reset={false} onSubmit={async (f) => { const { fees } = await api(`/students/${s.id}`, { method: "PUT", body: studentBody(f) }); await onDone(); return `Saved.${chargedText(fees)}`; }}>
      <StudentFields s={s} me={me} status={status}><Field label="Status" name="status" options={STUDENT_STATUS} value={status} onChange={(e) => setStatus(e.target.value)} /></StudentFields>
    </Form>
  );
}
/* Nothing pending can mean everything is paid, or that nobody has charged this student anything. The two must not look the same. */
const pendingText = (s) => (s.charged ? rs(s.balance) : s.status === "active" ? <span className="tag amb">Not charged yet</span> : "–");

const COLUMNS = { name: /^(?!.*(phone|mobile|whatsapp|contact))(student|name)/i, cls: /^class/i, section: /^(section|sec)/i, parent: /^(?!.*(phone|mobile|whatsapp|contact))(parent|father|mother|guardian)/i, emergency_phone: /emergency/i,
  phone: /(phone|mobile|whatsapp|contact)/i, email: /e-?mail/i, dob: /^(dob|date of birth)/i, admitted_on: /(admission date|date of admission|admitted on)/i, admission_no: /^(admission|adm)(?!.*date)/i, discount_percent: /discount/i, medical: /(medical|allerg|health)/i,
  opening_due: /(pending|balance|due amount|outstanding)/i, due_date: /^due ?date/i };

const columnsOf = (row) => {
  const at = {};
  row.forEach((h, i) => {
    const key = Object.keys(COLUMNS).find((k) => !(k in at) && COLUMNS[k].test(String(h ?? "").trim()));
    if (key) at[key] = i;
  });
  return at;
};
/* Matches spreadsheet columns by their headings, in any order. The school's name and a title may stand above the headings.
   lines holds the row number in the file for each student, so a problem can be found there. */
function toRows(table) {
  const top = table.slice(0, 30).findIndex((r) => ["name", "cls", "parent"].every((k) => k in columnsOf(r)));
  if (top < 0) throw new Error("We could not find the headings. One row needs Student name, Class and Parent name.");
  const at = columnsOf(table[top]);
  const rows = [], lines = [];
  table.forEach((r, n) => {
    if (n <= top || !r.some((c) => String(c ?? "").trim())) return;
    const row = Object.fromEntries(Object.entries(at).map(([key, i]) => [key, String(r[i] ?? "").trim()]));
    // "5-A" in one column is class 5, section A.
    const both = !("section" in at) && /^(?:class\s+)?(.+?)\s*[-/ ]\s*([A-Z])$/i.exec(row.cls);
    if (both) { row.cls = both[1]; row.section = both[2].toUpperCase(); }
    rows.push(row); lines.push(n + 1);
  });
  return { rows, lines };
}

/* Nothing is written until the preview has been seen and confirmed. */
function Import({ onDone }) {
  const { run, busy, notice } = useAction();
  const [paste, setPaste] = useState("");
  const [preview, setPreview] = useState(null);
  const check = async (table, file = "") => {
    const { rows, lines } = toRows(table);
    setPreview({ rows, file, line: (n) => lines[n - 1] ?? n, ...(await api("/students/import", { method: "POST", body: { rows, dryRun: true } })) });
  };
  return (
    <div>
      <p className="mut">The file needs the headings Student name, Class and Parent name. Optional: Section, Phone, Emergency phone, Date of birth, Admission no, Admission date, Discount, Medical notes, Pending fee, Due date.</p>
      <p className="mut">Pending fee is used only the first time a student has one. To refresh fees later, use ERP upload.</p>
      <label>Excel or CSV file<input type="file" accept=".xlsx,.xls,.csv,.tsv,.txt,.htm,.html" disabled={busy} onChange={(e) => { const file = e.target.files[0]; e.target.value = ""; if (file) { setPreview(null); run(async () => { const sheets = await readFile(file); await check(sheets.reduce((a, s) => (s.table.length > a.table.length ? s : a)).table, file.name); }); } }} /></label>
      <label>Or copy the cells in Excel and paste them here<textarea rows="4" value={paste} onChange={(e) => { setPaste(e.target.value); setPreview(null); }} /></label>
      <button className="btn alt" disabled={busy || !paste.trim()} onClick={() => run(() => check(paste.trim().split("\n").map((l) => l.split(l.includes("\t") ? "\t" : ","))))}>Check pasted rows</button>
      {preview && (
        <div className="card imported">
          {preview.file && <div className="mut">{preview.file}</div>}
          <b>{preview.add} to add, {preview.update} to update, {preview.errors.length} with problems.</b>
          {preview.renamed?.length > 0 && <p className="mut">Class names in the file were matched to yours: {preview.renamed.map(([from, to]) => `${from} is ${to}`).join(", ")}.</p>}
          {preview.errors.slice(0, 20).map((e) => <div className="err" key={e.row}>Row {preview.line(e.row)}: {e.message.replace(/ as row (\d+)/, (_, n) => ` as row ${preview.line(Number(n))}`)}</div>)}
          <div className="wrap"><table><tbody>{preview.sample.map((r) => <tr key={r.row}><td>Row {preview.line(r.row)}</td><td>{r.name}</td><td>{classOf(r)}</td><td>{r.parent}</td><td>{r.action}</td></tr>)}</tbody></table></div>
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

/* The filters above the student list. Empty means "do not narrow by this". */
const NO_FILTER = { cls: "", status: "", fees: "", transport: "" };
const passes = (s, f) => (!f.cls || (f.cls.startsWith("all:") ? s.cls === f.cls.slice(4) : classOf(s) === f.cls))
  && (!f.status || s.status === f.status)
  && (!f.fees || (f.fees === "pending" ? s.balance > 0 : f.fees === "overdue" ? s.overdue > 0 : f.fees === "uncharged" ? !s.charged && s.status === "active" : s.charged && !(s.balance > 0)))
  && (!f.transport || (f.transport === "on") === Boolean(s.route_id));
/* Every class in the list. A class with more than one section can be chosen whole or one section at a time. */
function classChoices(students) {
  const out = [["", "All classes"]];
  for (const cls of [...new Set(students.map((s) => s.cls))].sort(byClass)) {
    const sections = [...new Set(students.filter((s) => s.cls === cls).map(classOf))].sort(byClass);
    if (sections.length > 1) out.push([`all:${cls}`, `Class ${cls}, all sections`]);
    for (const name of sections) out.push([name, `Class ${name}`]);
  }
  return out;
}

export function Students({ me, sub }) {
  const { data, error, reload } = useLoad("/students");
  // Coming from a warning on Home, the address names one student, and their record opens straight away.
  const [open, setOpen] = useState(/^\d+$/.test(sub || "") ? Number(sub) : null);
  const [edit, setEdit] = useState(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(sub === "add");
  const [added, setAdded] = useState(0); // a fresh form for the next student
  const [importing, setImporting] = useState(sub === "import");
  // Filters narrow the list; the search box then looks inside what is left.
  const [filter, setFilter] = useState(NO_FILTER);
  const all = data || [];
  const list = all.filter((s) => passes(s, filter)).filter((s) => `${s.name} ${s.parent} ${classOf(s)} ${s.phone} ${s.admission_no} ${s.enrolment_no}`.toLowerCase().includes(query.trim().toLowerCase()));
  const [shown, more] = useShown(list, query + JSON.stringify(filter));
  if (!data) return <Loading error={error} />;
  const set = (key) => (e) => setFilter({ ...filter, [key]: e.target.value });
  const narrowed = Object.values(filter).some(Boolean) || query.trim() !== "";
  const pick = (key, label, options) => (
    <select aria-label={label} className={filter[key] ? "set" : ""} value={filter[key]} onChange={set(key)}>
      {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>
  );
  const stopAdding = () => { setAdding(false); history.replaceState(null, "", "#/Students"); };
  return (
    <>
      <div className="row between"><h2>Students ({data.length})</h2>
        <div className="row">
          <button className="btn" onClick={() => setAdding(true)}>Add a student</button>
          {me.can.import && <button className="btn alt" onClick={() => setImporting(true)}>Import from Excel</button>}
        </div></div>
      <div className="card">
        <div className="row filters">
          <input className="find" type="search" aria-label="Search students" placeholder="Search by name, number, parent or phone" value={query} onChange={(e) => setQuery(e.target.value)} />
          {pick("cls", "Class", classChoices(all))}
          {new Set(all.map((s) => s.status)).size > 1 && pick("status", "Status", [["", "Any status"], ...STUDENT_STATUS.filter(([key]) => all.some((s) => s.status === key))])}
          {pick("fees", "Fees", [["", "Any fees"], ["pending", "Fees pending"], ["overdue", "Fees overdue"], ["clear", "Nothing pending"], ["uncharged", "Not charged yet"]])}
          {all.some((s) => s.route_id) && pick("transport", "Transport", [["", "Any transport"], ["on", "Uses school transport"], ["off", "No school transport"]])}
          {narrowed && <button className="btn sm alt" onClick={() => { setFilter(NO_FILTER); setQuery(""); }}>Clear</button>}
        </div>
        {narrowed && <p className="mut tally">{list.length} of {all.length} students{list.some((s) => s.balance > 0) && <> · {rs(list.reduce((t, s) => t + Math.max(0, s.balance), 0))} pending between them</>}</p>}
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Name</th><th>Class</th><th>Parent</th><th>Phone</th><th>Pending</th><th></th></tr>
          {shown.map((s) => <tr key={s.id}><td><span className="named"><Face s={s} /><span><b>{s.name}</b>{s.status !== "active" && <span className="tag amb"> {STUDENT_STATUS.find((x) => x[0] === s.status)?.[1]}</span>}{s.enrolment_no && <small>{s.enrolment_no}</small>}</span></span></td><td data-label="Class">{classOf(s)}</td><td data-label="Parent">{s.parent}</td><td data-label="Phone">{s.phone}</td><td data-label="Pending">{pendingText(s)}</td>
            <td><button className="btn sm alt" onClick={() => setOpen(s.id)}>Open</button> <button className="btn sm alt" onClick={() => setEdit(s)}>Edit</button></td></tr>)}
        </tbody></table></div>
        {more}
        {!list.length && <p className="mut">{data.length ? "No student matches this. Change the search or the filters." : "No students yet. Press Add a student."}</p>}
      </div>
      {edit && <Modal title={`Edit ${edit.name}`} onClose={() => setEdit(null)}>
        <EditStudent key={edit.id} s={edit} me={me} onDone={reload} /></Modal>}
      {adding && <Modal title="Add a student" onClose={stopAdding}>
        <Form button="Add student" onSubmit={async (f) => { const file = f.photo?.size ? await toPhoto(f.photo) : null; const made = await api("/students", { method: "POST", body: studentBody(f) }); if (file) await api(`/students/${made.id}/photo`, { method: "POST", body: { file } }); await reload(); setAdded((n) => n + 1); return `Added.${made.enrolment_no ? ` The enrolment number is ${made.enrolment_no}.` : ""}${chargedText(made.fees)}`; }}><StudentFields key={added} me={me} /></Form></Modal>}
      {importing && <Modal title="Import from Excel" onClose={() => { setImporting(false); if (sub === "import") history.replaceState(null, "", "#/Students"); }}><Import onDone={reload} /></Modal>}
      {open && <StudentAccount id={open} me={me} onClose={() => { setOpen(null); history.replaceState(null, "", "#/Students"); reload(); }} />}
    </>
  );
}

export function MyClasses() {
  const { data, error } = useLoad("/students");
  const phone = usePhone();
  const [picked, setPicked] = useState("");
  const [query, setQuery] = useState("");
  if (!data) return <Loading error={error} />;
  const classes = [...new Set(data.map(classOf))].sort(byClass);
  if (!classes.length) return <><h2>My classes</h2><p className="mut">No class is assigned to you yet. Ask the school owner to add one.</p></>;
  const current = classes.includes(picked) ? picked : classes[0];
  // Looking for a name searches every class of this teacher, not only the one on the screen.
  const words = query.trim().toLowerCase();
  const found = data.filter((s) => (words ? `${s.name} ${s.enrolment_no}`.toLowerCase().includes(words) : classOf(s) === current));
  const medical = (s) => s.medical && <div className="mut"><span className="tag amb">Medical</span> {s.medical}</div>;
  if (phone) return (
    <>
      <input className="find" type="search" aria-label="Find a student" placeholder="Find a name or number" value={query} onChange={(e) => setQuery(e.target.value)} />
      {!words && classes.length > 1 && <Pills label="Class" value={current} onPick={setPicked} items={classes.map((c) => [c, `Class ${c}`])} />}
      <div className="card list">{found.map((s) => <div className="go" key={s.id}><Face s={s} /><div className="go-text"><b>{s.name}</b><small>{[words && `Class ${classOf(s)}`, s.enrolment_no, s.parent].filter(Boolean).join(" · ")}</small>{medical(s)}</div></div>)}
        {!found.length && <p className="mut">Nobody by that name in your classes.</p>}</div>
    </>
  );
  return (
    <>
      <h2>My classes</h2>
      {classes.map((c) => <div className="card" key={c}><h3>Class {c}</h3><div className="wrap"><table><tbody>
        {data.filter((s) => classOf(s) === c).map((s) => <tr key={s.id}><td><span className="named"><Face s={s} /><span><b>{s.name}</b>{s.enrolment_no && <small>{s.enrolment_no}</small>}{medical(s)}</span></span></td><td>{s.parent}</td></tr>)}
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

export const ACTIONS = { "student.created": "Added a student", "student.updated": "Changed a student", "students.imported": "Imported students", "erp.fees": "Updated fees from the ERP file", "erp.attendance": "Brought in attendance from the ERP file", "erp.marks": "Brought in marks from the ERP file", "guardian.added": "Added a guardian",
  "guardian.verified": "Checked a guardian", "attendance.saved": "Saved attendance", "payment.recorded": "Recorded a payment", "payment.cancelled": "Cancelled a receipt",
  "messages.approved": "Approved messages", "fee.saved": "Saved a fee", "fee.removed": "Removed a fee", "fee.billed": "Billed a fee", "enquiry.updated": "Updated an enquiry",
  "school.updated": "Changed school details", "class.added": "Added a class", "user.added": "Added a login", "user.removed": "Removed a login",
  "user.classes_changed": "Changed a teacher's classes", "report.exported": "Downloaded a report", "enquiry.added": "Added an enquiry", "attendance.corrected": "Corrected attendance",
  "leave.requested": "Added a leave request", "leave.decided": "Decided a leave request", "fee.charged": "Added a charge", "fee.waived": "Waived a fee",
  "notice.published": "Published a notice", "notice.withdrawn": "Withdrew a notice", "parent.invited": "Gave a parent a login code", "parent.access_removed": "Stopped a parent's access",
  "homework.published": "Set homework", "homework.withdrawn": "Withdrew homework", "exam.created": "Created an exam", "marks.entered": "Entered marks", "marks.corrected": "Corrected published marks", "results.published": "Published results", "subjects.assigned": "Gave a subject to a teacher", "subjects.removed": "Removed a subject teacher", "result.rule_changed": "Changed the result rule", "exam.type_changed": "Changed an exam type", "exam.scheduled": "Made a date sheet", "password.changed": "Changed their own password", "password.reset": "Gave a temporary password", "user.restored": "Restored a login", "automation.changed": "Switched an automation", "user.phone_changed": "Changed a staff phone number", "channel.connected": "Connected a sending channel", "channel.disconnected": "Disconnected a sending channel", "platform.allowance_changed": "Changed a school's message allowance", "students.promoted": "Moved classes up for the new year", "class.seats_changed": "Changed the seats in a class",
  "staff.attendance_saved": "Saved staff attendance", "staff.leave_requested": "Asked for staff leave", "staff.leave_decided": "Answered a staff leave request", "staff.salary_changed": "Changed a salary", "payroll.saved": "Saved a month's salary", "payroll.paid": "Marked a salary as paid",
  "expense.recorded": "Wrote down an expense", "expense.cancelled": "Cancelled an expense", "budget.changed": "Changed a budget",
  "store.product_saved": "Changed what the store sells", "store.vendor_saved": "Changed a vendor", "store.order_placed": "Took a store order", "store.order_changed": "Changed a store order",
  "quiz.created": "Wrote an online test", "quiz.published": "Gave an online test to a class",
  "student.photo_added": "Added a student's photo", "student.photo_removed": "Removed a student's photo",
  "seating.room_saved": "Changed an exam room", "seating.plan_made": "Made a seating plan", "seating.plan_changed": "Changed a seating plan", "seating.plan_removed": "Deleted a seating plan",
  "timetable.saved": "Changed a timetable", "timetable.periods_changed": "Changed the school's periods", "syllabus.topics_added": "Added syllabus topics", "syllabus.topic_changed": "Changed a syllabus topic", "syllabus.topic_removed": "Removed a syllabus topic",
  "certificate.issued": "Issued a certificate", "route.saved": "Saved a transport route", "route.billed": "Billed a transport route", "student.route_changed": "Changed a student's transport route",
  "event.added": "Added an event", "event.changed": "Changed an event", "event.cancelled": "Cancelled an event", "assistant.on": "Let parents use the assistant", "assistant.off": "Switched the parents' assistant off",
  "assistant.phone_key": "Made a key for the phone assistant", "assistant.phone_off": "Disconnected the phone assistant",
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
