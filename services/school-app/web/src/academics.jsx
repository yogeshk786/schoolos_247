/* Homework, exams and marks for staff and teachers. */
import { useState } from "react";
import { api, useLoad, useAction, Form, Field, Loading, nice, byClass, classOf } from "./lib.jsx";

/* The classes this person can write for: a teacher's own, or every class with students. */
function useClasses() {
  const { data, error } = useLoad("/students?view=names");
  const classes = data && [...new Set(data.filter((s) => s.active).map(classOf))].sort(byClass);
  return { classes, error };
}
const splitClass = (value) => { const [cls, section = ""] = value.split("-"); return { cls, section }; };
const writes = (me) => me.user.role === "teacher" || me.can.academics;

export function Homework({ me }) {
  const { data, error, reload } = useLoad("/homework");
  const { classes, error: classError } = useClasses();
  const { run, notice } = useAction();
  if (!data || !classes) return <Loading error={error || classError} />;
  return (
    <>
      <h2>Homework</h2>
      {writes(me) && classes.length > 0 && <div className="card"><h3>Set homework</h3>
        <Form button="Publish to class" onSubmit={async (f) => { await api("/homework", { method: "POST", body: { ...f, ...splitClass(f.class) } }); await reload(); return "Published."; }}>
          <div className="form"><Field label="Class" name="class" options={classes} /><Field label="Subject" name="subject" required /><Field label="Homework" name="title" required />
            <Field label="Due date" name="due_date" type="date" min={me.today} defaultValue={me.today} required /></div>
          <label>Details<textarea name="details" rows="2" /></label>
        </Form></div>}
      {notice}
      {data.map((h) => <div className="card" key={h.id}>
        <div className="row between"><b>{h.subject}: {h.title}</b><span className="tag">Class {classOf(h)}</span></div>
        <div className="pre">{h.details}</div><div className="mut">Due {nice(h.due_date)} · {h.who}</div>
        {writes(me) && <button className="btn sm alt" onClick={() => run(async () => { await api(`/homework/${h.id}/withdraw`, { method: "POST" }); await reload(); })}>Withdraw</button>}
      </div>)}
      {!data.length && <p className="mut">No homework yet.</p>}
    </>
  );
}

function MarkSheet({ id, me, onClose }) {
  const { data: d, error, reload } = useLoad(`/exams/${id}`);
  const [changes, setChanges] = useState({});
  const [reason, setReason] = useState("");
  const { run, busy, notice } = useAction();
  if (!d) return <Loading error={error} />;
  const published = Boolean(d.exam.published_at);
  const editable = published ? me.can.academics : writes(me);
  const saved = Object.fromEntries(d.marks.map((m) => [`${m.student_id}|${m.subject}`, m.absent ? "AB" : String(m.score)]));
  const value = (key) => changes[key] ?? saved[key] ?? "";
  const changed = Object.entries(changes).filter(([key, v]) => v.trim().toUpperCase() !== (saved[key] ?? ""));
  const save = () => api(`/exams/${id}/marks`, { method: "PUT", body: { reason, marks: changed.map(([key, score]) => { const [student, subject] = key.split("|"); return { student_id: Number(student), subject, score }; }) } });
  return (
    <div className="card">
      <div className="row between"><h3>{d.exam.name} · Class {classOf(d.exam)}</h3><button className="btn sm alt" onClick={onClose}>Close</button></div>
      <p className="mut">{published ? "Published. Parents can see these marks." : "Draft. Parents cannot see this yet. If a child was absent, press Ab."}</p>
      <div className="wrap"><table><tbody>
        <tr><th>Student</th>{d.subjects.map((s) => <th key={s.subject}>{s.subject} ({s.max_marks})</th>)}</tr>
        {d.students.map((s) => <tr key={s.id}><td>{s.name}</td>{d.subjects.map((x) => { const key = `${s.id}|${x.subject}`; const absent = value(key).trim().toUpperCase() === "AB"; return <td key={x.subject}>
          <input className="mark" inputMode="decimal" aria-label={`${s.name}, ${x.subject}`} value={value(key)} disabled={!editable} onChange={(e) => setChanges({ ...changes, [key]: e.target.value })} />{" "}
          <button type="button" className={`btn sm ${absent ? "" : "alt"}`} aria-label={`${s.name} absent for ${x.subject}`} aria-pressed={absent} disabled={!editable} onClick={() => setChanges({ ...changes, [key]: !absent ? "AB" : saved[key] === "AB" ? "" : saved[key] ?? "" })}>Ab</button></td>; })}</tr>)}
      </tbody></table></div>
      {published && changed.length > 0 && <label>Why are published marks being changed?<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
      {notice}
      <div className="row">
        {editable && <button className="btn" disabled={busy || !changed.length || (published && !reason.trim())} onClick={() => run(async () => { const r = await save(); await reload(); setChanges({}); setReason(""); return `Saved ${r.changed} mark(s).`; })}>Save marks</button>}
        {me.can.academics && !published && <button className="btn alt" disabled={busy || changed.length > 0} onClick={() => run(async () => { await api(`/exams/${id}/publish`, { method: "POST" }); await reload(); return "Published. Parents can now see the results."; })}>Approve and publish</button>}
      </div>
    </div>
  );
}

export function Exams({ me }) {
  const { data, error, reload } = useLoad("/exams");
  const { classes, error: classError } = useClasses();
  const [chosen, setChosen] = useState(null);
  if (!data || !classes) return <Loading error={error || classError} />;
  return (
    <>
      <h2>Exams and results</h2>
      <div className="card"><div className="wrap"><table><tbody>
        <tr><th>Exam</th><th>Class</th><th>Date</th><th>Results</th><th></th></tr>
        {data.map((e) => <tr key={e.id}><td>{e.name}</td><td>{classOf(e)}</td><td>{nice(e.date)}</td><td>{e.published_at ? <span className="tag">Published</span> : <span className="tag amb">Draft</span>}</td>
          <td><button className="btn sm alt" onClick={() => setChosen(e.id)}>Marks</button></td></tr>)}
      </tbody></table></div>{!data.length && <p className="mut">No exams yet.</p>}</div>
      {chosen && <MarkSheet key={chosen} id={chosen} me={me} onClose={() => { setChosen(null); reload(); }} />}
      {me.can.academics && classes.length > 0 && <div className="card"><h3>Create an exam</h3>
        <Form button="Create exam" onSubmit={async (f) => { await api("/exams", { method: "POST", body: { ...f, ...splitClass(f.class) } }); await reload(); return "Created."; }}>
          <div className="form"><Field label="Exam name" name="name" placeholder="Half yearly" required /><Field label="Class" name="class" options={classes} /><Field label="Date" name="date" type="date" defaultValue={me.today} required />
            <Field label="Subjects and maximum marks" name="subjects" placeholder="Maths:100, English:100" required /></div>
        </Form></div>}
    </>
  );
}
