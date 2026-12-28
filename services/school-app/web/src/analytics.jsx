/* Analytics: the school's figures over time, and how one exam went. */
import { useState } from "react";
import { api, useLoad, useAction, Modal, Loading, rs, nice } from "./lib.jsx";
import { Columns, Line, Bars } from "./charts.jsx";

const monthShort = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short" });
const dayShort = (d) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const STAGE = { new: "New", contacted: "Spoken to", visit: "Visited", applied: "Applied", documents: "Documents in", offered: "Seat offered", admitted: "Admitted", lost: "Not joining" };
const percent = (n) => `${n}%`;

/* The same figures in a few plain sentences, written by the assistant when asked. */
function Written({ ready }) {
  const [report, setReport] = useState(null);
  const { run, busy, notice } = useAction();
  return (
    <div className="card"><div className="row between"><h3>This month in words</h3>
      {ready && <button className="btn sm" disabled={busy} onClick={() => run(async () => setReport(await api("/analytics/report", { method: "POST" })))}>{report ? "Write it again" : "Write the report"}</button>}</div>
      {!ready && <p className="mut">This needs the AI key, the same one the Ask box on Home uses.</p>}
      {ready && !report && !busy && <p className="mut">The assistant reads the figures on this page and writes what is going well, what needs attention and three things to do this week. It is given numbers only, never a name.</p>}
      {notice}
      {report && <><div className="pre written">{report.text}</div>
        <div className="row noprint"><button className="btn sm alt" onClick={() => navigator.clipboard?.writeText(report.text)}>Copy</button><span className="mut">Written by the assistant from the figures below. Read it before you share it.</span></div></>}
    </div>
  );
}

export function Analytics({ me, go }) {
  const { data: d, error } = useLoad("/analytics", { gap: 20 });
  if (!d) return <Loading error={error} />;
  const t = d.totals;
  const asked = d.admissions.months.at(-1);
  return (
    <>
      <h2>Analytics</h2>
      <div className="card figures">
        <button className="figure" onClick={() => go("Students")}><span className="mut">Students</span><b className="num">{t.students}</b></button>
        <button className="figure" onClick={() => go("Attendance")}><span className="mut">Attendance this month</span><b className="num">{t.daysMarked ? percent(t.attendance) : "Not marked"}</b></button>
        <button className="figure" onClick={() => go("Reports")}><span className="mut">Fees received this month</span><b className="num">{rs(t.collected)}</b></button>
        <button className="figure" onClick={() => go("Pending fees")}><span className="mut">Fees pending</span><b className={`num ${t.overdue ? "red" : ""}`}>{rs(t.pending)}</b></button>
      </div>
      {d.month && <Written ready={me.ask} />}
      <div className="two wide">
        {d.money && <div className="card"><h3>Fees received against money spent</h3><p className="mut">The last six months. Spending includes salaries marked as paid.</p>
          <Columns label="Fees received against money spent, by month" series={["Fees received", "Spent"]} format={rs}
            rows={d.money.map((m) => ({ name: monthShort(m.month), values: [m.income, m.spent], note: `Left over: ${m.left < 0 ? "-" : ""}${rs(Math.abs(m.left))}` }))} /></div>}
        <div className="card"><h3>Attendance, day by day</h3><p className="mut">The share of students present on each of the last {d.attendance.length} school days marked.</p>
          <Line label="Attendance by day" name="Present" format={percent} ceiling={100} reference={{ value: d.minimum, name: `Min ${d.minimum}%` }}
            points={d.attendance.map((a) => ({ name: dayShort(a.date), value: a.percent, note: `${a.present} of ${a.marked} students` }))} /></div>
        <div className="card"><h3>Admission enquiries</h3><p className="mut">Where each enquiry of the last 12 months stands. This month: {asked.asked} asked, {asked.admitted} admitted.</p>
          <Bars label="Enquiries by stage" rows={d.admissions.stages.map((s) => ({ name: STAGE[s.stage] || s.stage, value: s.count }))} /></div>
        <div className="card"><h3>Exam results</h3><p className="mut">The average mark in each of the latest exams. The pass mark is {d.pass}%.</p>
          <Bars label="Average mark by exam" max={100} format={percent} rows={d.exams.map((e) => ({ name: `${e.name} · ${e.cls}`, value: e.average, note: `${e.passed}% passed · ${e.students} students` }))} /></div>
      </div>
      <div className="card"><h3>Class by class</h3>
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Class</th><th>Students</th><th>Attendance this month</th><th>Fees pending</th><th>Of which overdue</th><th>Latest exam average</th></tr>
          {d.classes.map((c) => (
            <tr key={c.cls}><td><b>Class {c.cls}</b></td><td data-label="Students">{c.students}</td>
              <td data-label="Attendance this month">{c.attendance === null ? <span className="mut">Not marked</span> : <span className={c.attendance < d.minimum ? "tag red" : "tag"}>{percent(c.attendance)}</span>}</td>
              <td data-label="Fees pending">{rs(c.pending)}</td><td data-label="Of which overdue">{c.overdue ? <span className="tag amb">{rs(c.overdue)}</span> : rs(0)}</td>
              <td data-label="Latest exam average">{c.exam ? `${percent(c.exam.average)} in ${c.exam.name}` : <span className="mut">No marks yet</span>}</td></tr>))}
        </tbody></table></div>
        {!d.classes.length && <p className="mut">Add students to see each class here.</p>}
      </div>
    </>
  );
}

/* How one exam went. Opened from the Exams page. */
export function ExamAnalysis({ id, onClose }) {
  const { data: d, error } = useLoad(`/exams/${id}/analysis`);
  return (
    <Modal title={d ? `${d.exam.name} · Class ${d.exam.cls}${d.exam.section ? `-${d.exam.section}` : ""} · ${nice(d.exam.date)}` : "Exam analysis"} onClose={onClose}>
      {!d ? <Loading error={error} /> : !d.students ? <p className="mut">No marks have been entered for this exam yet.</p> : <>
        <div className="card figures">
          <div className="figure"><span className="mut">Class average</span><b className="num">{percent(d.average)}</b></div>
          <div className="figure"><span className="mut">Highest</span><b className="num">{percent(d.highest)}</b></div>
          <div className="figure"><span className="mut">Lowest</span><b className="num">{percent(d.lowest)}</b></div>
          <div className="figure"><span className="mut">Passed ({d.pass}% and above)</span><b className="num">{percent(d.passed)}</b></div>
        </div>
        <h3>Average in each subject</h3>
        <Bars label="Average by subject" max={100} format={percent} rows={d.subjects.map((s) => ({ name: s.subject, value: s.average, note: `highest ${s.highest}, lowest ${s.lowest} of ${s.max}` }))} />
        <h3 className="sub">How the marks are spread</h3>
        <Bars label="Students in each band" rows={d.bands.map((b) => ({ name: b.label, value: b.students }))} />
        <div className="two sub">
          <div><h3>Top of the class</h3>{d.top.map((s, i) => <div className="row between item" key={s.id}><span>{i + 1}. {s.name}</span><b>{percent(s.percent)}</b></div>)}</div>
          <div><h3>Below the pass mark</h3>{d.help.map((s) => <div className="row between item" key={s.id}><span>{s.name}</span><span className="tag red">{percent(s.percent)}</span></div>)}
            {!d.help.length && <p className="mut">Nobody. Every student passed.</p>}</div>
        </div>
        <p className="mut">A student's percentage is their marks over the full marks of the papers they sat. {d.students} students have marks.</p>
      </>}
    </Modal>
  );
}
