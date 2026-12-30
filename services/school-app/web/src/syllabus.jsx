/* The syllabus: the topics of each subject in order, the lesson plan for each, and which sections have been taught it. */
import { SubjectField } from "./pick.jsx";
import { useRef, useState } from "react";
import { api, useLoad, useAction, usePhone, Form, Field, Modal, Loading, classOf } from "./lib.jsx";
import { Go } from "./phone.jsx";

const monthName = (m) => (m ? new Date(`${m}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" }) : "");
const share = (done, total) => (total ? Math.round((done / total) * 100) : 0);

/* Every class and subject at a glance. Pressing a row opens it below. */
function Coverage({ rows, onOpen }) {
  const phone = usePhone();
  if (!rows.length) return null;
  const how = (r) => (r.late > 0 ? <span className="tag amb">{r.late} behind the plan</span> : r.done === r.total ? <span className="tag">Finished</span> : <span className="tag plain">On plan</span>);
  if (phone) return <div className="card list">{rows.map((r) => <Go key={`${r.cls}|${r.section}|${r.subject}`} title={`Class ${classOf(r)} · ${r.subject}`} end={how(r)} onClick={() => onOpen(r.cls, r.subject)}
    sub={<>{r.done} of {r.total} topics<span className="bar" role="img" aria-label={`${share(r.done, r.total)}% taught`}><i style={{ width: `${share(r.done, r.total)}%` }} /></span></>} />)}</div>;
  return (
    <div className="card"><h3>How far each class has got</h3>
      <div className="wrap"><table className="cards"><tbody>
        <tr><th>Class</th><th>Subject</th><th>Taught</th><th></th><th></th></tr>
        {rows.map((r) => (
          <tr key={`${r.cls}|${r.section}|${r.subject}`}>
            <td><b>Class {classOf(r)}</b></td><td data-label="Subject">{r.subject}</td>
            <td data-label="Taught">{r.done} of {r.total} topics<div className="bar" role="img" aria-label={`${share(r.done, r.total)}% taught`}><i style={{ width: `${share(r.done, r.total)}%` }} /></div></td>
            <td>{how(r)}</td>
            <td><button className="btn sm alt" onClick={() => onOpen(r.cls, r.subject)}>Open</button></td>
          </tr>))}
      </tbody></table></div>
    </div>
  );
}

export function Syllabus() {
  const lists = useLoad("/syllabus/classes");
  const overview = useLoad("/syllabus/overview");
  const [cls, setCls] = useState("");
  const [subject, setSubject] = useState(null);
  const [plan, setPlan] = useState(null);
  const { run, busy, notice } = useAction();
  const topics = useRef(null);
  const klass = cls || lists.data?.classes[0] || "";
  const about = subject ?? lists.data?.subjects[0] ?? "";
  const page = useLoad(klass && about ? `/syllabus?cls=${encodeURIComponent(klass)}&subject=${encodeURIComponent(about)}` : "/syllabus/classes");
  if (!lists.data || !overview.data) return <Loading error={lists.error || overview.error} />;
  if (!lists.data.classes.length) return <><h2>Syllabus</h2><div className="card"><p className="mut">No class is set up for you yet. Classes are added in Settings, and teachers are given their classes on the Staff page.</p></div></>;
  const d = klass && about && page.data?.topics ? page.data : null;
  const again = async () => { await page.reload(); await overview.reload(); };
  const tick = (t, section) => run(async () => { await api(`/syllabus/topics/${t.id}/done`, { method: "POST", body: { section, done: !t.done[section] } }); await again(); });
  const taught = d ? d.topics.filter((t) => d.sections.length && d.sections.every((s) => t.done[s])).length : 0;
  return (
    <>
      <h2>Syllabus</h2>
      <Coverage rows={overview.data} onOpen={(c, s) => { setCls(c); setSubject(s); topics.current.scrollIntoView({ behavior: "smooth" }); }} />
      <div className="card topics" ref={topics}>
        <div className="row filters">
          <select aria-label="Class" value={klass} onChange={(e) => setCls(e.target.value)}>{lists.data.classes.map((c) => <option key={c} value={c}>Class {c}</option>)}</select>
          <SubjectField quiet name="" value={about} onPick={setSubject} />
        </div>
        {!about && <p className="mut">Choose a subject from the list.</p>}
        {about && !d && <Loading error={page.error} />}
        {d && <>
          <h3>Class {klass} · {about}{d.topics.length > 0 && <span className="count">{taught} of {d.topics.length} taught in every section</span>}</h3>
          {notice}
          {!d.topics.length && <p className="mut">No topics yet for this subject.{d.edit ? " Add them below, one per line, in the order they are taught." : ""}</p>}
          {d.topics.map((t, i) => (
            <div className="row item topic" key={t.id}>
              <span className="chip">{i + 1}</span>
              <div className="about"><b>{t.title}</b>
                <div className="mut">{[t.planned_for && `Planned for ${monthName(t.planned_for)}`, t.plan ? "Lesson plan written" : "No lesson plan yet"].filter(Boolean).join(" · ")}</div></div>
              <div className="row">
                {d.sections.map((s) => (
                  <button key={s} className={`btn sm ${t.done[s] ? "" : "alt"}`} disabled={busy || !d.tick.includes(s)} aria-pressed={Boolean(t.done[s])}
                    title={t.done[s] ? `Taught on ${t.done[s]}` : d.tick.includes(s) ? "Press when this has been taught" : "Only this section's teacher can tick it"} onClick={() => tick(t, s)}>
                    {d.sections.length > 1 || s ? `${s || "Class"}: ` : ""}{t.done[s] ? "Taught" : "Not yet"}</button>))}
                <button className="btn sm alt" onClick={() => setPlan(t)}>{d.edit ? "Plan" : "See plan"}</button>
              </div>
            </div>))}
          {d.edit && <>
            <h3 className="sub">Add topics</h3>
            <Form button="Add topics" onSubmit={async (f) => { const r = await api("/syllabus/topics", { method: "POST", body: { cls: klass, subject: about, titles: f.titles, planned_for: f.planned_for } }); await lists.reload(); await again(); return `Added ${r.added} topic(s).`; }}>
              <label>Topics, one on each line<textarea name="titles" rows="4" required placeholder={"Fractions\nDecimals\nArea and perimeter"} /></label>
              <div className="form"><Field label="Planned for the month (optional)" name="planned_for" type="month" /></div>
            </Form></>}
        </>}
      </div>
      {plan && d && (
        <Modal title={`${plan.title} · Class ${klass} ${about}`} onClose={() => setPlan(null)}>
          {d.edit ? (
            <>
              <Form button="Save" reset={false} onSubmit={async (f) => { await api(`/syllabus/topics/${plan.id}`, { method: "PUT", body: f }); await again(); return "Saved."; }}>
                <div className="form"><Field label="Topic" name="title" defaultValue={plan.title} required maxLength="160" /><Field label="Planned for the month" name="planned_for" type="month" defaultValue={plan.planned_for} /></div>
                <label>Lesson plan: what will be taught, how, and what work is given<textarea name="plan" rows="7" maxLength="2000" defaultValue={plan.plan} placeholder={"Aim: understand halves and quarters.\nActivity: fold paper strips.\nClass work: exercise 7.1, questions 1 to 6.\nHome work: questions 7 to 10."} /></label>
              </Form>
              <button className="btn alt" onClick={async () => { if (!confirm(`Remove "${plan.title}" from the syllabus?`)) return; await api(`/syllabus/topics/${plan.id}/delete`, { method: "POST" }); await again(); setPlan(null); }}>Remove this topic</button>
            </>
          ) : <div className="pre">{plan.plan || "No lesson plan has been written for this topic yet."}</div>}
        </Modal>)}
    </>
  );
}
