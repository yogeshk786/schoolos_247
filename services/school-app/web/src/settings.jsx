/* Settings: one topic at a time. The list on the left picks the topic, and each topic saves by itself. */
import { ClassField, SectionsField, SubjectField, STANDARD } from "./pick.jsx";
import { useEffect, useRef, useState } from "react";
import { api, useLoad, useAction, Form, Field, Loading, byClass, classOf } from "./lib.jsx";

const SECTIONS = [
  { key: "school", group: "School", needs: "setup", title: "School profile", about: "Your school's name and contact details. They are printed on receipts, report cards, certificates and messages to parents." },
  { key: "admissions", group: "School", needs: "setup", title: "Admissions", about: "Every student gets an enrolment number by itself: there is nothing to set. These boxes are for your own register number, if you keep one." },
  { key: "fees", group: "School", needs: "setup", title: "Fees", about: "How parents pay you, and the discount for brothers and sisters." },
  { key: "attendance", group: "School", needs: "setup", title: "Attendance", about: "When attendance closes for the day, and how much attendance a student needs." },
  { key: "exams", group: "School", needs: "setup", title: "Exams and grades", about: "The grades printed on report cards." },
  { key: "messages", group: "School", needs: "setup", title: "Messages", about: "The language of the messages written to parents." },
  { key: "classes", group: "Classes", needs: "structure", title: "Classes and seats", about: "Every class and section, and how many seats each one has." },
  { key: "subjects", group: "Classes", needs: "structure", title: "Subjects", about: "The subjects your school teaches. Exams, marks and homework use this list." },
  { key: "year", group: "Classes", needs: "structure", title: "New academic year", about: "Move every class up one step when a new year begins." },
];

/* One setting: what it is and what it changes on the left, the box to change it on the right. */
function Setting({ label, hint, name, options, ...rest }) {
  const id = `set-${name}`;
  const described = hint ? `${id}-hint` : undefined;
  return (
    <div className="setting">
      <div><label htmlFor={id}>{label}</label>{hint && <small id={described}>{hint}</small>}</div>
      {options
        ? <select id={id} name={name} aria-describedby={described} {...rest}>{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>
        : <input id={id} name={name} aria-describedby={described} {...rest} />}
    </div>
  );
}

/* The school's details are saved together, so a topic sends its own boxes along with the rest as they stand. */
function SchoolForm({ me, onChange, children }) {
  const s = me.school;
  const rest = { name: s.name, lang: s.lang, phone: s.phone ?? "", address: s.address ?? "", upi_id: s.upi_id ?? "", academic_year: s.academic_year ?? "", attendance_cutoff: s.attendance_cutoff ?? "", grade_scale: s.grade_scale ?? "" };
  return (
    <div className="card setcard">
      <Form button="Save changes" reset={false} onSubmit={async (f) => { await api("/school", { method: "PUT", body: { ...rest, ...f } }); await onChange(); return "Saved."; }}>{children}</Form>
    </div>
  );
}

function School({ me, onChange }) {
  const s = me.school;
  return (
    <SchoolForm me={me} onChange={onChange}>
      <Setting label="School name" name="name" defaultValue={s.name} required />
      <Setting label="Office phone" hint="Printed next to the address, so parents know where to call." name="phone" inputMode="tel" defaultValue={s.phone} />
      <Setting label="Address" hint="Printed under the school's name on receipts, report cards, certificates and fee statements." name="address" defaultValue={s.address} />
      <Setting label="Academic year" hint="Printed on report cards and certificates. Starting a new academic year can change it for you." name="academic_year" defaultValue={s.academic_year} placeholder="2026-27" />
    </SchoolForm>
  );
}

function Admissions({ me, onChange }) {
  const [prefix, setPrefix] = useState(me.school.admission_prefix || "");
  const [next, setNext] = useState(String(me.school.admission_next || 1));
  return (
    <SchoolForm me={me} onChange={onChange}>
      <Setting label="Your register numbers start with" hint="Only if your school keeps its own register numbers, for example GV/2027/. Leave it empty if you do not." name="admission_prefix" value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="GV/2027/" maxLength="20" />
      <Setting label="Next number" hint="The next student you add gets this register number. It goes up by one each time." name="admission_next" type="number" min="1" inputMode="numeric" value={next} onChange={(e) => setNext(e.target.value)} />
      <p className="setnote">{prefix.trim()
        ? <>The next student you add will get <b>{prefix.trim()}{String(next || 1).padStart(4, "0")}</b>.</>
        : "The enrolment number is given by the app. A register number of your own can be typed on each student, or left empty."}</p>
    </SchoolForm>
  );
}

function Fees({ me, onChange }) {
  const s = me.school;
  return (
    <>
      <SchoolForm me={me} onChange={onChange}>
        <Setting label="UPI ID for parents to pay" hint="Parents get a Pay with UPI button on their fee statement. It looks like school@bank." name="upi_id" defaultValue={s.upi_id} placeholder="school@bank" />
        <Setting label="Sibling discount %" hint="Taken off new bills for a second child onwards in the same family. 0 switches it off." name="sibling_discount" type="number" min="0" max="100" inputMode="numeric" defaultValue={s.sibling_discount} />
      </SchoolForm>
      <p className="setnote">The fee for each class and the transport routes are on the <a href="#/Fee%20structure">Fee structure</a> page.</p>
    </>
  );
}

function AttendanceRules({ me, onChange }) {
  const s = me.school;
  return (
    <SchoolForm me={me} onChange={onChange}>
      <Setting label="Teachers must save attendance by" hint="After this time a teacher can no longer save the day; the office records it. A teacher whose class is still unmarked is reminded." name="attendance_cutoff" type="time" defaultValue={s.attendance_cutoff} />
      <Setting label="Minimum attendance %" hint="A student below this is listed in the monthly report, with a letter for the parent." name="attendance_minimum" type="number" min="0" max="100" inputMode="numeric" defaultValue={s.attendance_minimum} />
    </SchoolForm>
  );
}

function Grades({ me, onChange }) {
  const [scale, setScale] = useState(me.school.grade_scale || "");
  const steps = scale.split(",").map((part) => part.split(":").map((x) => x.trim())).filter(([name, from]) => name && from !== undefined && from !== "" && !Number.isNaN(Number(from)));
  return (
    <>
      <SchoolForm me={me} onChange={onChange}>
        <Setting label="Grades" hint="Write each grade and the lowest percentage that earns it, with commas between them. For example A:80, B:60, C:40." name="grade_scale" value={scale} onChange={(e) => setScale(e.target.value)} />
        {steps.length > 0 && <div className="row setnote">{steps.map(([name, from]) => <span className="tag plain" key={name}>{name} · {from}% and above</span>)}</div>}
      </SchoolForm>
      <p className="setnote">Pass marks, exam types and the rule for the final result are on the <a href="#/Exams">Exams</a> page.</p>
    </>
  );
}

function Language({ me, onChange }) {
  return (
    <>
      <SchoolForm me={me} onChange={onChange}>
        <Setting label="Message language" hint="Reminders, receipts and notices to parents are written in this language." name="lang" defaultValue={me.school.lang} options={[["en", "English"], ["hi", "Hindi"]]} />
      </SchoolForm>
      <p className="setnote">Connect WhatsApp, SMS and email on the <a href="#/Channels">Channels</a> page. Choose what is sent by itself on the <a href="#/Automations">Automations</a> page.</p>
    </>
  );
}

function Classes() {
  const { data, error, reload } = useLoad("/structure");
  if (!data) return <Loading error={error} />;
  return (
    <>
      <div className="card setcard">
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Class</th><th>Students</th><th>Seats</th><th></th></tr>
          {data.classes.map((c) => { const full = c.capacity > 0 && c.students >= c.capacity; return (
            <tr key={classOf(c)}><td><b>Class {classOf(c)}</b></td><td data-label="Students">{c.students}</td>
              <td data-label="Seats">{c.capacity ? <span className={`tag ${full ? "red" : ""}`}>{full ? "Full" : `${c.capacity - c.students} free`} · {c.capacity} seats</span> : <span className="mut">Not set</span>}</td>
              <td className="inline-form"><Form button="Save" reset={false} onSubmit={async (f) => { await api("/classes/capacity", { method: "PUT", body: { cls: c.cls, section: c.section, capacity: Number(f.capacity || 0) } }); await reload(); return "Saved."; }}>
                <input aria-label={`Seats in class ${classOf(c)}`} name="capacity" type="number" min="0" max="5000" inputMode="numeric" defaultValue={c.capacity || ""} placeholder="Seats" /></Form></td></tr>); })}
        </tbody></table></div>
        {!data.classes.length && <p className="mut">No classes yet. Add the first one below.</p>}
      </div>
      <div className="card setcard"><h3>Add a class</h3>
        <Form button="Add class" onSubmit={async (f) => { await api("/classes", { method: "POST", body: { ...f, capacity: Number(f.capacity || 0) } }); await reload(); return "Added."; }}>
          <div className="form"><ClassField required /><Field label="Seats in each section (optional)" name="capacity" type="number" min="0" max="5000" /></div>
          <SectionsField />
        </Form></div>
      <p className="setnote">Seats are compared with admission enquiries on the <a href="#/Admissions">Admissions</a> page.</p>
    </>
  );
}

function Subjects() {
  const { data, error, reload } = useLoad("/structure");
  if (!data) return <Loading error={error} />;
  return (
    <div className="card setcard">
      <div className="row">{data.subjects.map((s) => <span className="tag plain" key={s.id}>{s.name}</span>)}</div>
      {!data.subjects.length && <p className="mut">No subjects yet.</p>}
      <Form button="Add subject" onSubmit={async (f) => { await api("/subjects", { method: "POST", body: f }); await reload(); return "Added."; }}><SubjectField label="New subject" name="name" required skip={data.subjects.map((s) => s.name)} /></Form>
    </div>
  );
}

/* The next class up: 5 goes to 6, Nursery to LKG, LKG to UKG, UKG to 1. Anything else is left for the person to fill in. */
const nextClass = (cls, top) => (/^\d+$/.test(cls) ? (Number(cls) >= top ? "" : String(Number(cls) + 1)) : { nursery: "LKG", lkg: "UKG", ukg: "1", kg: "1", "pre-primary": "1" }[cls.toLowerCase()] ?? cls);

/* Moves every class up at the start of a new academic year. Nothing changes until the check has been seen. */
function NewYear({ me, onChange }) {
  const { data, error, reload } = useLoad("/structure");
  if (!data) return <Loading error={error} />;
  const names = [...new Set(data.classes.filter((c) => c.students > 0).map((c) => c.cls))].sort(byClass);
  if (!names.length) return <div className="card setcard"><p className="mut">There are no students to move yet.</p></div>;
  return <Promote names={names} year={me.school.academic_year} onDone={async () => { await reload(); await onChange(); }} />;
}

function Promote({ names, year, onDone }) {
  const top = Math.max(0, ...names.filter((c) => /^\d+$/.test(c)).map(Number));
  const [moves, setMoves] = useState(() => Object.fromEntries(names.map((c) => [c, nextClass(c, top)])));
  const [next, setNext] = useState("");
  const [preview, setPreview] = useState(null);
  const { run, busy, notice } = useAction();
  const send = (dryRun) => api("/students/promote", { method: "POST", body: { moves, year: next, dryRun } });
  return (
    <div className="card setcard">
      <p className="mut">Every student moves up one class in a single step. Fees, marks and attendance stay with each student. A class that moves to nothing has finished school: its students become "Passed out".</p>
      <div className="form">{names.map((c) => <label key={c}>Class {c} moves to<select value={moves[c] ?? ""} onChange={(e) => { setMoves({ ...moves, [c]: e.target.value }); setPreview(null); }}><option value="">Nothing: passed out</option>{[...new Set([...STANDARD, ...names, moves[c]].filter(Boolean))].map((x) => <option key={x} value={x}>Class {x}</option>)}</select></label>)}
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

const PANELS = { school: School, admissions: Admissions, fees: Fees, attendance: AttendanceRules, exams: Grades, messages: Language, classes: Classes, subjects: Subjects, year: NewYear };

export function Settings({ me, sub, go, onChange }) {
  const sections = SECTIONS.filter((s) => me.can[s.needs]);
  const current = sections.find((s) => s.key === sub) || sections[0];
  const groups = [...new Set(sections.map((s) => s.group))];
  const Panel = PANELS[current.key];
  // On a phone the topics are a row that scrolls sideways, so the open topic is brought into view.
  const nav = useRef(null);
  useEffect(() => { const on = nav.current?.querySelector(".on"); if (on && nav.current.scrollWidth > nav.current.clientWidth) nav.current.scrollLeft = on.offsetLeft - nav.current.offsetLeft - 12; }, [current.key]);
  return (
    <>
      <h2>Settings</h2>
      <div className="settings">
        <div className="setnav" ref={nav} role="navigation" aria-label="Settings topics">
          {groups.map((g) => <div key={g}><div className="setgroup">{g}</div>
            {sections.filter((s) => s.group === g).map((s) => <button key={s.key} className={s.key === current.key ? "on" : ""} aria-current={s.key === current.key ? "page" : undefined} onClick={() => go("Settings", s.key)}>{s.title}</button>)}</div>)}
          {me.can.setup && <div><div className="setgroup">People</div><button onClick={() => go("Staff")}>Staff logins <span aria-hidden="true">→</span></button></div>}
        </div>
        <div className="setbody" key={current.key}>
          <div className="sethead"><h3>{current.title}</h3><p className="mut">{current.about}</p></div>
          <Panel me={me} onChange={onChange} />
        </div>
      </div>
    </>
  );
}
