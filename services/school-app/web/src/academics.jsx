/* Homework, exams and marks for staff and teachers. */
import { useState } from "react";
import { api, useLoad, useAction, Form, Field, Modal, Loading, nice, byClass, classOf } from "./lib.jsx";

/* The classes this person can write for: a teacher's own, or every class with students. */
function useClasses() {
  const { data, error } = useLoad("/students?view=names");
  const classes = data && [...new Set(data.filter((s) => s.active).map(classOf))].sort(byClass);
  return { classes, error };
}
const splitClass = (value) => { const [cls, section = ""] = value.split("-"); return { cls, section }; };
const writes = (me) => me.user.role === "teacher" || me.can.academics;

const ClassChecks = ({ classes }) => (
  <fieldset className="checks"><legend>Classes</legend>
    {classes.map((c) => <label key={c}><input type="checkbox" name={`class:${c}`} />{c}</label>)}
  </fieldset>
);
const chosenClasses = (f, classes) => classes.filter((c) => f[`class:${c}`]).map(splitClass);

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
        {d.students.map((s) => <tr key={s.id}><td>{s.name}</td>{d.subjects.map((x) => { if (!s.subjects.includes(x.subject)) return <td key={x.subject}>-</td>; const key = `${s.id}|${x.subject}`; const absent = value(key).trim().toUpperCase() === "AB"; return <td key={x.subject}>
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

/* One printed page per student. Remarks and signatures are left blank to be written by hand. */
function ReportCards({ id, onClose }) {
  const { data: d, error } = useLoad(`/exams/${id}/report-cards`);
  return (
    <Modal title="Report cards" onClose={onClose}>
      {!d ? <Loading error={error} /> : (
        <>
          <p className="noprint row"><button className="btn" onClick={() => window.print()}>Print or save as PDF</button><span className="mut">{d.cards.length} report card(s), one on each page.</span></p>
          {d.cards.map((c) => (
            <section className="report" key={c.id}>
              <div className="report-head"><h2>{d.school.name}</h2><div>{[d.school.address, d.school.phone].filter(Boolean).join(" · ")}</div>
                <b>Report card · {d.exam.name}{d.school.academic_year && ` · ${d.school.academic_year}`}</b></div>
              <table><tbody>
                <tr><th>Student</th><td>{c.name}</td><th>Class</th><td>{classOf(c)}</td></tr>
                <tr><th>Parent</th><td>{c.parent}</td><th>Admission no.</th><td>{c.admission_no || "-"}</td></tr>
              </tbody></table>
              <table><tbody>
                <tr><th>Subject</th><th>Maximum</th><th>Marks</th></tr>
                {c.subjects.map((s) => <tr key={s.subject}><td>{s.subject}</td><td>{s.max_marks}</td><td>{s.absent ? "Absent" : s.score ?? "-"}</td></tr>)}
                <tr><td><b>Total</b></td><td><b>{c.max}</b></td><td><b>{c.total}</b></td></tr>
              </tbody></table>
              <p>Percentage: <b>{c.percent}%</b> · Grade: <b>{c.grade}</b></p>
              <p>Attendance since {nice(d.since)}: {c.attendance ? <b>{c.attendance.present} of {c.attendance.days} days</b> : "not recorded"}</p>
              <p className="remarks">Remarks:</p>
              <div className="signs"><span>Class teacher</span><span>Principal</span><span>Parent</span></div>
            </section>
          ))}
          {!d.cards.length && <p className="mut">No marks were entered for this exam.</p>}
        </>
      )}
    </Modal>
  );
}

/* Which teacher types, and is reminded about, each subject. */
function SubjectTeachers({ classes }) {
  const { data, error, reload } = useLoad("/subject-teachers");
  const { run, busy, notice } = useAction();
  if (!data) return <Loading error={error} />;
  return (
    <div className="card"><h3>Who teaches what</h3>
      <p className="mut">Each teacher can then enter marks for their own subject, and reminders go to the right person.</p>
      {!data.teachers.length ? <p>Add a teacher login in Settings first.</p> : (
        <Form button="Save" onSubmit={async (f) => { await api("/subject-teachers", { method: "POST", body: { user_id: f.user_id, subject: f.subject, classes: chosenClasses(f, classes) } }); await reload(); return "Saved."; }}>
          <div className="form"><Field label="Teacher" name="user_id" options={data.teachers.map((t) => [t.id, t.name])} /><Field label="Subject" name="subject" placeholder="Maths" required /></div>
          <ClassChecks classes={classes} />
        </Form>)}
      {notice}
      {data.list.length > 0 && <div className="wrap"><table><tbody>
        <tr><th>Class</th><th>Subject</th><th>Teacher</th><th></th></tr>
        {data.list.map((a) => <tr key={a.id}><td>{classOf(a)}</td><td>{a.subject}</td><td>{a.name}</td>
          <td><button className="btn sm alt" disabled={busy} onClick={() => run(async () => { await api(`/subject-teachers/${a.id}/remove`, { method: "POST" }); await reload(); })}>Remove</button></td></tr>)}
      </tbody></table></div>}
    </div>
  );
}

export function Exams({ me, sub }) {
  const { data, error, reload } = useLoad("/exams");
  const { classes, error: classError } = useClasses();
  const [chosen, setChosen] = useState(Number(sub) || null);
  const [printing, setPrinting] = useState(null);
  if (!data || !classes) return <Loading error={error || classError} />;
  return (
    <>
      <h2>Exams and results</h2>
      <div className="card"><div className="wrap"><table><tbody>
        <tr><th>Exam</th><th>Class</th><th>Date</th><th>Results</th><th></th></tr>
        {data.map((e) => <tr key={e.id}><td>{e.name}</td><td>{classOf(e)}</td><td>{nice(e.date)}</td><td>{e.published_at ? <span className="tag">Published</span> : <span className="tag amb">Draft</span>}</td>
          <td><button className="btn sm alt" onClick={() => setChosen(e.id)}>Marks</button>{" "}{e.published_at && <button className="btn sm" onClick={() => setPrinting(e.id)}>Report cards</button>}</td></tr>)}
      </tbody></table></div>{!data.length && <p className="mut">No exams yet.</p>}</div>
      {printing && <ReportCards id={printing} onClose={() => setPrinting(null)} />}
      {chosen && <MarkSheet key={chosen} id={chosen} me={me} onClose={() => { setChosen(null); reload(); }} />}
      {me.can.academics && classes.length > 0 && <div className="card"><h3>Create an exam</h3>
        <Form button="Create exam" onSubmit={async (f) => {
          const r = await api("/exams", { method: "POST", body: { name: f.name, date: f.date, subjects: f.subjects, classes: chosenClasses(f, classes) } });
          await reload();
          return `Created for ${r.created} class(es).${r.skipped ? ` ${r.skipped} already had it.` : ""}`;
        }}>
          <div className="form"><Field label="Exam name" name="name" placeholder="Half yearly" required /><Field label="Date" name="date" type="date" defaultValue={me.today} required />
            <Field label="Subjects and maximum marks" name="subjects" placeholder="Maths:100, English:100" required /></div>
          <ClassChecks classes={classes} />
        </Form></div>}
      {me.can.academics && classes.length > 0 && <SubjectTeachers classes={classes} />}
    </>
  );
}
