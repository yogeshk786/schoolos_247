/* A student's face and results: the photo with its buttons, the small round picture used in lists, and how they are doing in exams. */
import { useRef } from "react";
import { api, useAction, Loading, nice, classOf, fileUrl, toPhoto } from "./lib.jsx";
import { initials } from "./shell.jsx";
import { Columns, Bars } from "./charts.jsx";

const percent = (n) => `${n}%`;
const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;

/* The round picture beside a name. Without a photo it shows the initials. */
export const Face = ({ s, parent }) => (s.photo_id
  ? <img className="avatar face" src={fileUrl(s.photo_id, parent)} alt="" loading="lazy" />
  : <span className="avatar face" aria-hidden="true">{initials(s.name)}</span>);

/* The photo on the student's page. A picture from a phone is cut to passport shape and made small before it is sent. */
export function PhotoBox({ s, onChange }) {
  const input = useRef(null);
  const { run, busy, notice } = useAction();
  const send = (file) => run(async () => { await api(`/students/${s.id}/photo`, { method: "POST", body: { file } }); await onChange(); });
  return (
    <div className="photobox">
      {s.photo_id ? <img src={fileUrl(s.photo_id)} alt={`Photo of ${s.name}`} /> : <span className="nophoto">{initials(s.name)}</span>}
      <input ref={input} className="hide" type="file" accept="image/*" tabIndex="-1" aria-label={`Photo of ${s.name}`} onChange={async (e) => { const file = e.target.files[0]; e.target.value = ""; if (file) run(async () => { await api(`/students/${s.id}/photo`, { method: "POST", body: { file: await toPhoto(file) } }); await onChange(); }); }} />
      <div className="row noprint"><button className="btn sm alt" disabled={busy} onClick={() => input.current.click()}>{s.photo_id ? "Change photo" : "Add photo"}</button>
        {s.photo_id && <button className="btn sm alt" disabled={busy} onClick={() => { if (confirm(`Remove ${s.name}'s photo?`)) send(null); }}>Remove</button>}</div>
      {notice}
    </div>
  );
}

function OneExam({ e, open }) {
  const missing = e.subjects.filter((s) => !s.entered).length;
  return (
    <details className="examrow" open={open}>
      <summary><span><b>{e.name}</b> <span className="mut">Class {classOf(e)} · {nice(e.date)}</span></span>
        <span className="row"><b>{percent(e.percent)}</b><span className="tag plain">Grade {e.grade}</span><span className="mut">{nth(e.place)} of {e.of}</span></span></summary>
      {(!e.published || missing > 0) && <p className="mut">{!e.published && "Not published yet, so the parent cannot see this. "}{missing > 0 && `${missing} mark${missing === 1 ? " is" : "s are"} still to be entered.`}</p>}
      <div className="wrap"><table><tbody>
        <tr><th>Subject</th><th>Marks</th><th>Percent</th><th>Class average</th></tr>
        {e.subjects.map((s) => <tr key={s.subject}><td>{s.subject}</td><td>{!s.entered ? <span className="mut">Not entered</span> : s.absent ? <span className="tag red">Absent</span> : `${s.score} of ${s.max}`}</td>
          <td>{s.entered ? percent(s.percent) : "-"}</td><td>{s.classAverage ? percent(s.classAverage) : "-"}</td></tr>)}
      </tbody></table></div>
    </details>
  );
}

/* d is what the server worked out: the exams oldest first, each subject over all of them, and the online tests. */
export function Performance({ d, error }) {
  if (!d) return <Loading error={error} />;
  if (!d.exams.length && !d.tests.length) return <div className="card"><p className="mut">No marks have been entered for this student yet. Marks are typed on the Exams page, and appear here at once.</p></div>;
  const last = d.exams.at(-1);
  const [best, weak] = [d.subjects[0], d.subjects.at(-1)];
  return (
    <>
      {last && <>
        <div className="card figures">
          <div className="figure"><span className="mut">Latest: {last.name}</span><b className="num">{percent(last.percent)}</b></div>
          <div className="figure"><span className="mut">Place in class</span><b className="num">{nth(last.place)} of {last.of}</b></div>
          <div className="figure"><span className="mut">Class average</span><b className="num">{percent(last.classAverage)}</b></div>
          <div className="figure"><span className="mut">Average of {d.exams.length} exam{d.exams.length === 1 ? "" : "s"}</span><b className={`num ${d.average < d.pass ? "red" : ""}`}>{percent(d.average)}</b></div>
        </div>
        {d.subjects.length > 1 && best.percent > weak.percent && <p>Strongest in <b>{best.subject}</b> ({percent(best.percent)}). Needs the most help in <b>{weak.subject}</b> ({percent(weak.percent)}).</p>}
        <div className="card"><h3>Exam by exam</h3>
          <Columns label="Marks in each exam against the class average" series={["This student", "Class average"]} format={percent} tick={percent} ceiling={100}
            rows={d.exams.slice(-8).map((e) => ({ name: e.name.length > 13 ? `${e.name.slice(0, 12)}…` : e.name, values: [e.percent, e.classAverage], note: `${nth(e.place)} of ${e.of}` }))} /></div>
        <div className="card"><h3>Subject by subject</h3>
          <Bars label="Average in each subject" max={100} format={percent} rows={d.subjects.map((s) => ({ name: s.subject, value: s.percent, note: `class average ${percent(s.classAverage)}${s.percent < d.pass ? " · below the pass mark" : ""}` }))} /></div>
        <div className="card"><h3>Every exam</h3>{[...d.exams].reverse().map((e, i) => <OneExam key={e.id} e={e} open={i === 0} />)}</div>
      </>}
      {d.tests.length > 0 && <div className="card"><h3>Online tests</h3>
        {d.tests.map((t, i) => <div className="row between item" key={i}><span><b>{t.title}</b> <span className="mut">{t.subject}</span></span><span>{t.score} of {t.total} <span className="mut">({percent(t.percent)})</span></span></div>)}</div>}
      <p className="mut">Percentages are worked out as on the report card: a paper missed counts as zero.</p>
    </>
  );
}
