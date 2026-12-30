/* Homework, exams and marks for staff and teachers. */
import { SubjectField, SubjectMarks } from "./pick.jsx";
import { ExamAnalysis } from "./analytics.jsx";
import { Photo } from "./performance.jsx";
import { useState } from "react";
import { Compose, Due, Pills, say } from "./phone.jsx";
import { ReportCard } from "./report.jsx";
import { api, useLoad, useAction, useDraft, usePhone, Form, Field, Modal, Loading, nice, dayOf, timeOf, byClass, classOf, Files, FileField, attach, fileUrl } from "./lib.jsx";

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
  const phone = usePhone();
  if (!data || !classes) return <Loading error={error || classError} />;
  const withdraw = (h) => run(async () => { await api(`/homework/${h.id}/withdraw`, { method: "POST" }); await reload(); });
  return (
    <>
      <h2>Homework</h2>
      {writes(me) && classes.length > 0 && <Compose title="Set homework">{(done) => (
        <Form button="Publish to class" onSubmit={async ({ file, ...f }) => { const made = await api("/homework", { method: "POST", body: { ...f, ...splitClass(f.class) } }); await attach("homework", made.id, file); await reload(); return done("Published."); }}>
          <div className="form"><Field label="Class" name="class" options={classes} /><SubjectField required /><Field label="Homework" name="title" required />
            <Field label="Due date" name="due_date" type="date" min={me.today} defaultValue={me.today} required /></div>
          <label>Details<textarea name="details" rows="2" /></label>
          <FileField label="Attach a worksheet: PDF or photo (optional)" />
        </Form>)}</Compose>}
      {notice}
      {phone && data.map((h) => <div className="card" key={h.id}><div className="row between"><span className="mut">Class {classOf(h)} · {h.subject}</span><Due day={h.due_date} today={me.today} /></div>
        <b>{h.title}</b>{h.details && <div className="pre">{h.details}</div>}<Files list={h.files} />
        <div className="row between"><span className="mut">Set by {h.who}</span>{writes(me) && <button className="more" onClick={() => confirm(`Withdraw "${h.title}"? Parents will no longer see it.`) && withdraw(h)}>Withdraw</button>}</div></div>)}
      {!phone && data.map((h) => <div className="card" key={h.id}>
        <div className="row between"><b>{h.subject}: {h.title}</b><span className="tag plain">Class {classOf(h)}</span></div>
        <div className="pre">{h.details}</div><Files list={h.files} /><div className="mut">Due {nice(h.due_date)} · {h.who}</div>
        {writes(me) && <button className="btn sm alt" onClick={() => withdraw(h)}>Withdraw</button>}
      </div>)}
      {!data.length && <p className="mut">No homework yet.</p>}
    </>
  );
}

/* Marks on a phone: one subject at a time, one child to a line. The Next key on the keypad goes to the child below. */
function MarkLines({ d, value, put, saved, editable }) {
  const left = (x) => d.students.filter((s) => s.subjects.includes(x) && value(`${s.id}|${x}`) === "").length;
  const [picked, setPicked] = useState(() => (d.subjects.find((x) => left(x.subject)) || d.subjects[0])?.subject);
  const subject = d.subjects.find((x) => x.subject === picked) || d.subjects[0];
  if (!subject) return <p className="mut">There is no subject for you to mark in this exam.</p>;
  const next = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const all = [...document.querySelectorAll(".markline input:not(:disabled)")];
    (all[all.indexOf(e.currentTarget) + 1] || e.currentTarget).focus();
    if (e.currentTarget === all.at(-1)) e.currentTarget.blur();
  };
  return (
    <>
      <Pills label="Subject" value={subject.subject} onPick={setPicked} items={d.subjects.map((x) => [x.subject, x.subject, left(x.subject) > 0 && <i>{left(x.subject)}<span className="hide"> to enter</span></i>])} />
      <p className="mut">Out of {subject.max_marks}. Press Ab if the child was absent.</p>
      {d.students.filter((s) => s.subjects.includes(subject.subject)).map((s) => {
        const key = `${s.id}|${subject.subject}`;
        const now = value(key);
        const absent = now.trim().toUpperCase() === "AB";
        return (
          <div className="markline" key={s.id}><label htmlFor={`m${key}`}>{s.name}</label>
            <button type="button" className={`btn sm ${absent ? "" : "alt"}`} aria-label={`${s.name} absent for ${subject.subject}`} aria-pressed={absent} disabled={!editable} onClick={() => put(key, !absent ? "AB" : saved[key] === "AB" ? "" : saved[key] ?? "")}>Ab</button>
            <input id={`m${key}`} inputMode="decimal" enterKeyHint="next" autoComplete="off" aria-label={`${s.name}, ${subject.subject}`} aria-invalid={Number(now) > subject.max_marks} value={now} disabled={!editable} onKeyDown={next} onFocus={(e) => e.target.select()} onChange={(e) => put(key, e.target.value)} /></div>);
      })}
    </>
  );
}

function MarkSheet({ id, me, onClose }) {
  const { data: d, error, reload } = useLoad(`/exams/${id}`);
  const [changes, setChanges] = useDraft(`marks ${me.user.id} ${id}`);
  const phone = usePhone();
  const [reason, setReason] = useState("");
  const { run, busy, notice } = useAction();
  if (!d) return <Loading error={error} />;
  const published = Boolean(d.exam.published_at);
  const editable = published ? me.can.academics : writes(me);
  const saved = Object.fromEntries(d.marks.map((m) => [`${m.student_id}|${m.subject}`, m.absent ? "AB" : String(m.score)]));
  const value = (key) => changes[key] ?? saved[key] ?? "";
  const changed = Object.entries(changes).filter(([key, v]) => v.trim().toUpperCase() !== (saved[key] ?? ""));
  // Worked out as the marks are typed, once every subject of a child has a mark or Ab.
  const sum = (s) => {
    const typed = d.subjects.map((x) => value(`${s.id}|${x.subject}`).trim().toUpperCase());
    if (typed.some((v) => v !== "AB" && !/^(\d+(\.\d*)?|\.\d+)$/.test(v))) return null;
    const total = Math.round(typed.reduce((t, v) => t + (v === "AB" ? 0 : Number(v)), 0) * 100) / 100;
    const percent = Math.round((total / d.subjects.reduce((t, x) => t + x.max_marks, 0)) * 1000) / 10;
    return { total, percent, grade: d.scale.find((b) => percent >= b.min).name };
  };
  const save = () => api(`/exams/${id}/marks`, { method: "PUT", body: { reason, marks: changed.map(([key, score]) => { const [student, subject] = key.split("|"); return { student_id: Number(student), subject, score }; }) } });
  return (
    <div className="card">
      <div className="row between"><h3>{d.exam.name} · Class {classOf(d.exam)}</h3>{!phone && <button className="btn sm alt" onClick={onClose}>Close</button>}</div>
      <p className="mut">{published ? "Published. Parents can see these marks." : "Draft. Parents cannot see this yet. If a child was absent, press Ab."}</p>
      {phone && <MarkLines d={d} value={value} put={(key, v) => setChanges({ ...changes, [key]: v })} saved={saved} editable={editable} />}
      {!phone && <div className="wrap"><table><tbody>
        <tr><th>Student</th>{d.subjects.map((s) => <th key={s.subject}>{s.subject} ({s.max_marks})</th>)}{d.full && <><th>Total</th><th>%</th><th>Grade</th></>}</tr>
        {d.students.map((s) => <tr key={s.id}><td>{s.name}</td>{d.subjects.map((x) => { if (!s.subjects.includes(x.subject)) return <td key={x.subject}>-</td>; const key = `${s.id}|${x.subject}`; const absent = value(key).trim().toUpperCase() === "AB"; return <td key={x.subject}>
          <input className="mark" inputMode="decimal" aria-label={`${s.name}, ${x.subject}`} value={value(key)} disabled={!editable} onChange={(e) => setChanges({ ...changes, [key]: e.target.value })} />{" "}
          <button type="button" className={`btn sm ${absent ? "" : "alt"}`} aria-label={`${s.name} absent for ${x.subject}`} aria-pressed={absent} disabled={!editable} onClick={() => setChanges({ ...changes, [key]: !absent ? "AB" : saved[key] === "AB" ? "" : saved[key] ?? "" })}>Ab</button></td>; })}
          {d.full && (() => { const t = sum(s); return <><td><b>{t ? t.total : "-"}</b></td><td>{t ? `${t.percent}%` : "-"}</td><td>{t ? <span className="tag plain">{t.grade}</span> : "-"}</td></>; })()}</tr>)}
      </tbody></table></div>}
      <div className={phone ? "savebar" : ""}>
      {published && changed.length > 0 && <label>Why are published marks being changed?<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
      {notice}
      <div className="row">
        {editable && <button className="btn" disabled={busy || !changed.length || (published && !reason.trim())} onClick={() => run(async () => { const r = await save(); await reload(); setChanges({}); setReason(""); if (phone) say(`Saved ${r.changed} mark(s).`); return phone ? "" : `Saved ${r.changed} mark(s).`; })}>{phone && changed.length ? `Save ${changed.length} mark${changed.length === 1 ? "" : "s"}` : "Save marks"}</button>}
        {me.can.academics && !published && <button className="btn alt" disabled={busy || changed.length > 0} onClick={() => run(async () => { await api(`/exams/${id}/publish`, { method: "POST" }); await reload(); return "Published. Parents can now see the results."; })}>Approve and publish</button>}
      </div>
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
            <ReportCard key={c.id} school={d.school} exam={d.exam} since={d.since} c={c} />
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
      {!data.teachers.length ? <p>Add a teacher on the <a href="#/Staff">Staff</a> page first.</p> : (
        <Form button="Save" onSubmit={async (f) => { await api("/subject-teachers", { method: "POST", body: { user_id: f.user_id, subject: f.subject, classes: chosenClasses(f, classes) } }); await reload(); return "Saved."; }}>
          <div className="form"><Field label="Teacher" name="user_id" options={data.teachers.map((t) => [t.id, t.name])} /><SubjectField required /></div>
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

const Papers = ({ papers }) => (
  <table><tbody>
    <tr><th>Subject</th><th>Date</th><th>Time</th></tr>
    {papers.map((p) => <tr key={p.subject}><td>{p.subject}</td><td>{dayOf(p.paper_date)}</td><td>{timeOf(p)}</td></tr>)}
  </tbody></table>
);

/* When each paper is held. The owner or principal fills it in; everyone else reads and prints it. */
function DateSheet({ id, me, onClose, onSaved }) {
  const { data: d, error, reload } = useLoad(`/exams/${id}/schedule`);
  const [edits, setEdits] = useState({});
  const [all, setAll] = useState(true);
  const { run, busy, notice } = useAction();
  if (!d) return <Modal title="Date sheet" onClose={onClose}><Loading error={error} /></Modal>;
  const value = (p, k) => edits[p.subject]?.[k] ?? p[k];
  const set = (p, k, v) => setEdits({ ...edits, [p.subject]: { ...edits[p.subject], [k]: v } });
  const sundays = d.papers.filter((p) => value(p, "paper_date") && new Date(value(p, "paper_date") + "T00:00").getDay() === 0).map((p) => p.subject);
  const set_ = d.papers.filter((p) => p.paper_date);
  return (
    <Modal title={`Date sheet · ${d.exam.name}`} onClose={onClose}>
      {me.can.academics && <div className="noprint">
        <div className="wrap"><table><tbody>
          <tr><th>Subject</th><th>Date</th><th>From</th><th>To</th></tr>
          {d.papers.map((p) => <tr key={p.subject}><td>{p.subject}</td>
            <td><input type="date" aria-label={`${p.subject} date`} value={value(p, "paper_date")} onChange={(e) => set(p, "paper_date", e.target.value)} /></td>
            <td><input type="time" aria-label={`${p.subject} start time`} value={value(p, "start_time")} onChange={(e) => set(p, "start_time", e.target.value)} /></td>
            <td><input type="time" aria-label={`${p.subject} end time`} value={value(p, "end_time")} onChange={(e) => set(p, "end_time", e.target.value)} /></td></tr>)}
        </tbody></table></div>
        {sundays.length > 0 && <p className="err">On a Sunday: {sundays.join(", ")}.</p>}
        {d.group.length > 1 && <label className="row"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Use the same dates for all {d.group.length} classes: {d.group.map(classOf).join(", ")}</label>}
        {notice}
        <p><button className="btn" disabled={busy} onClick={() => run(async () => {
          const papers = d.papers.map((p) => ({ subject: p.subject, date: value(p, "paper_date"), start: value(p, "start_time"), end: value(p, "end_time") }));
          const r = await api(`/exams/${id}/schedule`, { method: "PUT", body: { papers, all: all && d.group.length > 1 } });
          await reload(); setEdits({}); await onSaved();
          return r.classes ? `Saved for ${r.classes} class(es). Parents with the app are told.` : "Nothing changed.";
        })}>Save date sheet</button></p>
      </div>}
      {set_.length > 0 ? <>
        <section className="report"><div className="report-head"><h2>{d.exam.name}</h2><b>Date sheet · Class {classOf(d.exam)}</b></div><Papers papers={set_} /></section>
        <p className="noprint"><button className="btn alt" onClick={() => window.print()}>Print date sheet</button></p>
      </> : <p className="mut">No dates have been set yet.</p>}
    </Modal>
  );
}

function HallTickets({ id, onClose }) {
  const { data: d, error } = useLoad(`/exams/${id}/hall-tickets`);
  const [settled, setSettled] = useState([]);
  // Printing waits for the photos, so no ticket comes out without its face.
  const coming = d ? d.students.filter((s) => s.photo_id && !settled.includes(s.photo_id)).length : 0;
  return (
    <Modal title="Hall tickets" onClose={onClose}>
      {!d ? <Loading error={error} /> : (
        <>
          <p className="noprint row"><button className="btn" disabled={coming > 0} onClick={() => window.print()}>{coming > 0 ? `Loading ${coming} photo(s)…` : "Print or save as PDF"}</button><span className="mut">{d.students.length} hall ticket(s).{d.students.some((s) => !s.seat) && " Make a plan on the Seating page to print each room and seat here."}</span></p>
          {d.students.map((s) => (
            <section className="report ticket" key={s.id}>
              <div className="report-head"><h2>{d.school.name}</h2><b>Hall ticket · {d.exam.name}</b></div>
              <div className="ticketrow"><div><table><tbody>
                <tr><th>Student</th><td>{s.name}</td><th>Class</th><td>{classOf(s)}</td></tr>
                <tr><th>Parent</th><td>{s.parent}</td><th>Enrolment no.</th><td><b>{[s.enrolment_no, s.admission_no && `register no. ${s.admission_no}`].filter(Boolean).join(" · ") || "-"}</b></td></tr>
                {s.seat && <tr><th>Room</th><td><b>{s.seat.room}</b></td><th>Seat</th><td><b>{s.seat.seat}</b></td></tr>}
              </tbody></table>
              </div>{s.photo_id && <Photo now className="ticketphoto" src={fileUrl(s.photo_id)} alt={`Photo of ${s.name}`} onSettled={() => setSettled((ids) => [...ids, s.photo_id])} />}</div>
              <Papers papers={d.papers} />
              <div className="signs"><span>Class teacher</span><span>Principal</span></div>
            </section>
          ))}
        </>
      )}
    </Modal>
  );
}

const KINDS = [["unit", "Unit test"], ["half", "Half-yearly"], ["annual", "Annual"], ["other", "Other (not counted)"]];
const mark = (n) => (n === null ? "-" : n);

/* The year's result for one class: a list to check, then one printed page for each child. */
function FinalResult({ cls, section, onClose }) {
  const { data: d, error } = useLoad(`/final?cls=${encodeURIComponent(cls)}&section=${encodeURIComponent(section)}`);
  return (
    <Modal title="Final result" onClose={onClose}>
      {!d ? <Loading error={error} /> : (
        <>
          <div className="noprint">
            <p className="mut">{d.year}-{String(d.year + 1).slice(2)} · Unit tests {d.rule.unit}% · Half-yearly {d.rule.half}% · Annual {d.rule.annual}% · Pass {d.rule.pass}% in every subject.</p>
            <p>Counted: {d.used.length ? d.used.map((e) => e.name).join(", ") : "no exams yet"}.</p>
            {d.ignored.length > 0 && <p className="err">Not counted: {d.ignored.map((e) => `${e.name} (${e.why})`).join(", ")}.</p>}
            <div className="wrap"><table><tbody>
              <tr><th>Student</th><th>Overall</th><th>Grade</th><th>Result</th></tr>
              {d.students.map((s) => <tr key={s.id}><td>{s.name}</td><td>{s.percent === null ? "-" : `${s.percent}%`}</td><td>{s.grade || "-"}</td>
                <td><span className={`tag ${s.result === "Passed" ? "" : s.result === "Incomplete" ? "amb" : "red"}`}>{s.result}{s.failed.length > 0 && `: ${s.failed.join(", ")}`}</span></td></tr>)}
            </tbody></table></div>
            {d.students.some((s) => s.percent !== null) && <p><button className="btn" onClick={() => window.print()}>Print final report cards</button></p>}
            {d.students.some((s) => s.result === "Incomplete") && <p className="mut">Incomplete children are not printed: a unit test, half-yearly or annual mark is missing.</p>}
          </div>
          {d.students.filter((s) => s.percent !== null).map((s) => (
            <section className="report" key={s.id}>
              <div className="report-head"><h2>{d.school.name}</h2><div>{[d.school.address, d.school.phone].filter(Boolean).join(" · ")}</div><b>Final report card · {d.year}-{String(d.year + 1).slice(2)}</b></div>
              <table><tbody>
                <tr><th>Student</th><td>{s.name}</td><th>Class</th><td>{classOf(s)}</td></tr>
                <tr><th>Parent</th><td>{s.parent}</td><th>Enrolment no.</th><td>{[s.enrolment_no, s.admission_no && `register no. ${s.admission_no}`].filter(Boolean).join(" · ") || "-"}</td></tr>
              </tbody></table>
              <table><tbody>
                <tr><th>Subject</th><th>Unit tests %</th><th>Half-yearly %</th><th>Annual %</th><th>Final %</th></tr>
                {s.rows.map((r) => <tr key={r.subject}><td>{r.subject}</td><td>{mark(r.unit)}</td><td>{mark(r.half)}</td><td>{mark(r.annual)}</td><td><b>{mark(r.final)}</b></td></tr>)}
              </tbody></table>
              <p className="mut">Marks are shown as percentages. Final = unit tests {d.rule.unit}% + half-yearly {d.rule.half}% + annual {d.rule.annual}%. Pass: {d.rule.pass}% in every subject.</p>
              <p>Overall: <b>{s.percent}%</b> · Grade: <b>{s.grade}</b> · Result: <b>{s.result}</b>{s.failed.length > 0 && ` (${s.failed.join(", ")})`}</p>
              <p className="remarks">Remarks:</p>
              <div className="signs"><span>Class teacher</span><span>Principal</span><span>Parent</span></div>
            </section>
          ))}
        </>
      )}
    </Modal>
  );
}

function FinalCard({ me, classes, onChange }) {
  const [unit, half, annual, pass] = me.school.result_rule.split(",");
  const [chosen, setChosen] = useState(classes[0]);
  const [open, setOpen] = useState(false);
  return (
    <div className="card"><h3>Final result</h3>
      <p className="mut">Adds up unit tests, half-yearly and annual from published exams.</p>
      <label>Class<select value={chosen} onChange={(e) => setChosen(e.target.value)}>{classes.map((c) => <option key={c}>{c}</option>)}</select></label>
      <button className="btn" onClick={() => setOpen(true)}>Show final result</button>
      {me.can.academics && <details><summary className="mut">Change the weightage or pass mark</summary>
        <Form button="Save rule" reset={false} onSubmit={async (f) => { await api("/result-rule", { method: "PUT", body: { unit: Number(f.unit), half: Number(f.half), annual: Number(f.annual), pass: Number(f.pass) } }); await onChange(); return "Saved."; }}>
          <div className="form"><Field label="Unit tests %" name="unit" type="number" min="0" max="100" defaultValue={unit} required /><Field label="Half-yearly %" name="half" type="number" min="0" max="100" defaultValue={half} required />
            <Field label="Annual %" name="annual" type="number" min="0" max="100" defaultValue={annual} required /><Field label="Pass mark %" name="pass" type="number" min="1" max="100" defaultValue={pass} required /></div>
        </Form></details>}
      {open && <FinalResult {...splitClass(chosen)} onClose={() => setOpen(false)} />}
    </div>
  );
}

export function Exams({ me, sub, go, onChange }) {
  const { data, error, reload } = useLoad("/exams");
  const { classes, error: classError } = useClasses();
  // On a phone the marks of one exam fill the screen, and the address names it, so Back returns to the list.
  const phone = usePhone();
  const [picked, setPicked] = useState(Number(sub) || null);
  const chosen = phone ? Number(sub) || null : picked;
  const setChosen = (id) => (phone ? go("Exams", id ? String(id) : "") : setPicked(id));
  const [printing, setPrinting] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [tickets, setTickets] = useState(null);
  if (!data || !classes) return <Loading error={error || classError} />;
  const type = (e) => (me.can.academics
    ? <select aria-label={`Type of ${e.name}, class ${classOf(e)}`} value={e.kind} onChange={async (ev) => { await api(`/exams/${e.id}/kind`, { method: "PUT", body: { kind: ev.target.value } }); await reload(); }}>
      <option value="">Choose type</option>{KINDS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
    : KINDS.find(([k]) => k === e.kind)?.[1] || "-");
  const state = (e) => (e.published_at ? <span className="tag">Published</span> : <span className="tag amb">Draft</span>);
  const buttons = (e) => <>
    <button className={`btn sm ${phone && !e.published_at ? "" : "alt"}`} onClick={() => setChosen(e.id)}>Marks</button>{" "}<button className="btn sm alt" onClick={() => setAnalysis(e.id)}>Analysis</button>{" "}<button className="btn sm alt" onClick={() => setSheet(e.id)}>Date sheet</button>{" "}
    {e.scheduled > 0 && <><button className="btn sm alt" onClick={() => setTickets(e.id)}>Hall tickets</button>{" "}</>}{e.published_at && <button className={`btn sm ${phone ? "alt" : ""}`} onClick={() => setPrinting(e.id)}>Report cards</button>}</>;
  if (phone && chosen) return <MarkSheet key={chosen} id={chosen} me={me} onClose={() => setChosen(null)} />;
  return (
    <>
      <h2>Exams and results</h2>
      {phone && data.map((e) => <div className="card exam" key={e.id}><div className="row between"><b>{e.name}</b>{state(e)}</div>
        <div className="mut">Class {classOf(e)} · {nice(e.date)}{!me.can.academics && <> · {type(e)}</>}</div>{me.can.academics && type(e)}
        <div className="row">{buttons(e)}</div></div>)}
      {phone && !data.length && <div className="card"><p className="mut">No exams yet.</p></div>}
      {!phone && <div className="card"><div className="wrap"><table><tbody>
        <tr><th>Exam</th><th>Type</th><th>Class</th><th>Date</th><th>Results</th><th></th></tr>
        {data.map((e) => <tr key={e.id}><td>{e.name}</td><td>{type(e)}</td><td>{classOf(e)}</td><td>{nice(e.date)}</td><td>{state(e)}</td><td className="acts">{buttons(e)}</td></tr>)}
      </tbody></table></div>{!data.length && <p className="mut">No exams yet.</p>}</div>}
      {analysis && <ExamAnalysis id={analysis} onClose={() => setAnalysis(null)} />}
      {sheet && <DateSheet id={sheet} me={me} onClose={() => setSheet(null)} onSaved={reload} />}
      {tickets && <HallTickets id={tickets} onClose={() => setTickets(null)} />}
      {printing && <ReportCards id={printing} onClose={() => setPrinting(null)} />}
      {chosen && <MarkSheet key={chosen} id={chosen} me={me} onClose={() => { setChosen(null); reload(); }} />}
      {me.can.academics && classes.length > 0 && <div className="card"><h3>Create an exam</h3>
        <Form button="Create exam" onSubmit={async (f) => {
          const r = await api("/exams", { method: "POST", body: { name: f.name, kind: f.kind, date: f.date, subjects: f.subjects, classes: chosenClasses(f, classes) } });
          await reload();
          return `Created for ${r.created} class(es).${r.skipped ? ` ${r.skipped} already had it.` : ""}`;
        }}>
          <div className="form"><Field label="Exam name" name="name" placeholder="Half yearly" required /><Field label="Type" name="kind" options={KINDS} /><Field label="Date" name="date" type="date" defaultValue={me.today} required /></div>
          <SubjectMarks />
          <ClassChecks classes={classes} />
        </Form></div>}
      {classes.length > 0 && <FinalCard me={me} classes={classes} onChange={onChange} />}
      {me.can.academics && classes.length > 0 && <SubjectTeachers classes={classes} />}
    </>
  );
}
