/* One student's report card for one exam. Used by staff for the whole class and by a parent for their child. */
import { nice, classOf } from "./lib.jsx";

export function ReportCard({ school, exam, since, c }) {
  return (
    <section className="report">
      <div className="report-head"><h2>{school.name}</h2><div>{[school.address, school.phone].filter(Boolean).join(" · ")}</div>
        <b>Report card · {exam.name}{school.academic_year && ` · ${school.academic_year}`}</b></div>
      <table><tbody>
        <tr><th>Student</th><td>{c.name}</td><th>Class</th><td>{classOf(c)}</td></tr>
        <tr><th>Parent</th><td>{c.parent}</td><th>Enrolment no.</th><td>{[c.enrolment_no, c.admission_no && `register no. ${c.admission_no}`].filter(Boolean).join(" · ") || "-"}</td></tr>
      </tbody></table>
      <table><tbody>
        <tr><th>Subject</th><th>Maximum</th><th>Marks</th></tr>
        {c.subjects.map((s) => <tr key={s.subject}><td>{s.subject}</td><td>{s.max_marks}</td><td>{s.absent ? "Absent" : s.score ?? "-"}</td></tr>)}
        <tr><td><b>Total</b></td><td><b>{c.max}</b></td><td><b>{c.total}</b></td></tr>
      </tbody></table>
      <p>Percentage: <b>{c.percent}%</b> · Grade: <b>{c.grade}</b></p>
      <p>Attendance since {nice(since)}: {c.attendance ? <b>{c.attendance.present} of {c.attendance.days} days</b> : "not recorded"}</p>
      <p className="remarks">Remarks:</p>
      <div className="signs"><span>Class teacher</span><span>Principal</span><span>Parent</span></div>
    </section>
  );
}
