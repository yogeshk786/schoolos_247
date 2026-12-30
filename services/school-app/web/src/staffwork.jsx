/* Staff at work: daily attendance, leave requests, each person's own page, and the month's payroll. */
import { useState } from "react";
import { Compose } from "./phone.jsx";
import { api, useLoad, useAction, Form, Field, Modal, Loading, rs, nice } from "./lib.jsx";
import { ROLE } from "./staff.jsx";

const MARKS = [["present", "Present"], ["absent", "Absent"], ["half", "Half day"], ["leave", "Leave"]];
const monthName = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const thisMonth = () => new Date().toLocaleDateString("en-CA").slice(0, 7);
const days = (n) => `${n} day${n === 1 ? "" : "s"}`;

/* Who came in today. Everyone starts as Present; a person on approved leave starts as Leave. */
export function StaffAttendance() {
  const [day, setDay] = useState("");
  const sheet = useLoad(`/staff/attendance${day ? `?date=${day}` : ""}`);
  const [month] = useState(thisMonth);
  const tally = useLoad(`/staff/attendance/month?month=${month}`);
  const [changes, setChanges] = useState({});
  const { run, busy, notice } = useAction();
  if (!sheet.data || !tally.data) return <Loading error={sheet.error || tally.error} />;
  const d = sheet.data;
  const mark = (p) => changes[p.id] ?? p.status ?? (p.onLeave ? "leave" : "present");
  const saved = d.staff.every((p) => p.status);
  return (
    <>
      <div className="card">
        <div className="row filters">
          <label className="inline">Day<input type="date" aria-label="Day" value={d.date} max={d.today} onChange={(e) => { setChanges({}); setDay(e.target.value); }} /></label>
          <span className="mut">{saved ? "Saved for this day. Change a mark and save again if it was wrong." : "Everyone starts as Present. Change only those who were not."}</span>
        </div>
        {d.staff.map((p) => (
          <div className="row between item" key={p.id}>
            <span><b>{p.name}</b> <span className="tag plain">{ROLE[p.role]}</span>{p.onLeave && <span className="tag amb">On approved leave</span>}</span>
            <span className="seg" role="group" aria-label={`Attendance for ${p.name}`}>{MARKS.map(([key, label]) => (
              <button key={key} className={mark(p) === key ? `on ${key === "half" ? "late" : key === "leave" ? "excused" : key}` : ""} aria-pressed={mark(p) === key} onClick={() => setChanges({ ...changes, [p.id]: key })}>{label}</button>))}</span>
          </div>))}
        {notice}
        <button className="btn" disabled={busy} onClick={() => run(async () => {
          await api("/staff/attendance", { method: "POST", body: { date: d.date, records: Object.fromEntries(d.staff.map((p) => [p.id, mark(p)])) } });
          setChanges({}); await sheet.reload(); await tally.reload(); return "Saved.";
        })}>Save staff attendance</button>
      </div>
      <div className="card"><h3>{monthName(tally.data.month)} so far</h3>
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Name</th><th>Present</th><th>Half days</th><th>Absent</th><th>Leave</th><th>Days marked</th></tr>
          {tally.data.staff.map((p) => <tr key={p.id}><td><b>{p.name}</b></td><td data-label="Present">{p.present}</td><td data-label="Half days">{p.half}</td>
            <td data-label="Absent">{p.absent ? <span className="tag red">{p.absent}</span> : 0}</td><td data-label="Leave">{p.leave}</td><td data-label="Days marked">{p.marked}</td></tr>)}
        </tbody></table></div>
      </div>
    </>
  );
}

const LEAVE_TAG = { pending: ["amb", "Waiting"], approved: ["", "Approved"], rejected: ["red", "Refused"], cancelled: ["plain", "Cancelled"] };
const span = (l) => (l.to_date === l.from_date ? nice(l.from_date) : `${nice(l.from_date)} to ${nice(l.to_date)}`);

/* Every leave request, waiting ones first. The owner or principal answers them. */
export function StaffLeave({ me }) {
  const { data, error, reload } = useLoad("/staff/leave");
  const sheet = useLoad("/staff/attendance");
  const people = sheet.data?.staff || [];
  const { run, busy, notice } = useAction();
  if (!data) return <Loading error={error} />;
  const decide = (l, status) => run(async () => {
    const note = status === "rejected" ? prompt(`Why is ${l.name}'s leave refused? They will see this.`) : "";
    if (note === null) return;
    await api(`/staff/leave/${l.id}/decide`, { method: "POST", body: { status, note } }); await reload();
  });
  return (
    <>
      <div className="card"><h3>Leave requests</h3>
        {notice}
        {data.map((l) => (
          <div className="row between item" key={l.id}>
            <div><b>{l.name}</b> <span className={`tag ${LEAVE_TAG[l.status][0]}`}>{LEAVE_TAG[l.status][1]}</span>
              <div className="mut">{span(l)} · {l.reason}{l.note && ` · Answer: ${l.note}`}</div></div>
            {l.status === "pending" && (l.user_id !== me.user.id || me.user.role === "owner") && <div className="row">
              <button className="btn sm" disabled={busy} onClick={() => decide(l, "approved")}>Approve</button>
              <button className="btn sm alt" disabled={busy} onClick={() => decide(l, "rejected")}>Refuse</button></div>}
          </div>))}
        {!data.length && <p className="mut">No leave has been asked for.</p>}
      </div>
      <div className="card"><h3>Write down leave for someone</h3>
        <p className="mut">For a person who phoned in, or cannot use the app. It still needs approving above.</p>
        <Form button="Add the request" onSubmit={async (f) => { await api("/staff/leave", { method: "POST", body: { ...f, user_id: Number(f.user_id) } }); await reload(); return "Added."; }}>
          <div className="form"><Field label="Who" name="user_id" options={people.map((p) => [p.id, p.name])} /><Field label="First day" name="from_date" type="date" required />
            <Field label="Last day (empty: one day)" name="to_date" type="date" /><Field label="Reason" name="reason" required maxLength="300" /></div>
        </Form></div>
    </>
  );
}

/* A salary slip, laid out for printing. */
function Slip({ school, name, role, row, onClose }) {
  const line = (label, value) => <tr><th>{label}</th><td>{value}</td></tr>;
  return (
    <Modal title="Salary slip" onClose={onClose}>
      <button className="btn noprint" onClick={() => print()}>Print or save as PDF</button>
      <div className="report certificate">
        <div className="report-head"><h2>{school.name}</h2><div>{[school.address, school.phone].filter(Boolean).join(" · ")}</div><b>Salary slip · {monthName(row.month)}</b></div>
        <table><tbody>
          {line("Name", name)}{line("Role", ROLE[role] || role)}{line("Monthly salary", rs(row.salary))}
          {line("Unpaid days", row.unpaid_days ? days(row.unpaid_days) : "None")}{line("Deduction", rs(row.deduction))}{line("Bonus or allowance", rs(row.bonus))}
          {line("Paid", <b>{rs(row.net)}</b>)}{line("Paid on", row.paid_on ? `${nice(row.paid_on)} · ${row.mode}` : "Not paid yet")}{row.note && line("Note", row.note)}
        </tbody></table>
        <div className="signs"><span>Received by</span><span>For the school</span></div>
      </div>
    </Modal>
  );
}

/* A person's own page: this month's attendance, their leave, and their salary slips. */
export function MyLeave({ me }) {
  const mine = useLoad("/staff/me");
  const leave = useLoad("/staff/leave");
  const [slip, setSlip] = useState(null);
  const { run, busy, notice } = useAction();
  if (!mine.data || !leave.data) return <Loading error={mine.error || leave.error} />;
  const a = mine.data.attendance;
  return (
    <>
      <h2>My leave</h2>
      <div className="card figures">
        {[["Present", a.present], ["Half days", a.half], ["Absent", a.absent], ["Leave", a.leave]].map(([label, n]) => <div className="figure" key={label}><span className="mut">{label} in {monthName(mine.data.month)}</span><b className="num">{n}</b></div>)}
      </div>
      <Compose title="Ask for leave">{(done) => (
        <Form button="Send the request" onSubmit={async (f) => { await api("/staff/leave", { method: "POST", body: f }); await leave.reload(); return done("Sent. You will see the answer here."); }}>
          <div className="form"><Field label="First day" name="from_date" type="date" required /><Field label="Last day (empty: one day)" name="to_date" type="date" /><Field label="Reason" name="reason" required maxLength="300" /></div>
        </Form>)}</Compose>
      <div className="card"><h3>My requests</h3>
        {notice}
        {leave.data.filter((l) => l.user_id === me.user.id).map((l) => (
          <div className="row between item" key={l.id}>
            <div><b>{span(l)}</b> <span className={`tag ${LEAVE_TAG[l.status][0]}`}>{LEAVE_TAG[l.status][1]}</span><div className="mut">{l.reason}{l.note && ` · Answer: ${l.note}`}</div></div>
            {l.status === "pending" && <button className="btn sm alt" disabled={busy} onClick={() => run(async () => { await api(`/staff/leave/${l.id}/cancel`, { method: "POST" }); await leave.reload(); })}>Cancel</button>}
          </div>))}
        {!leave.data.some((l) => l.user_id === me.user.id) && <p className="mut">You have not asked for any leave.</p>}
      </div>
      <div className="card"><h3>My salary slips</h3>
        {mine.data.slips.map((s) => <div className="row between item" key={s.id}><span><b>{monthName(s.month)}</b> <span className="mut">{rs(s.net)} · paid {nice(s.paid_on)}</span></span><button className="btn sm alt" onClick={() => setSlip(s)}>Open slip</button></div>)}
        {!mine.data.slips.length && <p className="mut">A slip appears here once the school marks a month's salary as paid.</p>}
      </div>
      {slip && <Slip school={me.school} name={me.user.name} role={me.user.role} row={slip} onClose={() => setSlip(null)} />}
    </>
  );
}

/* The month's pay sheet. What attendance says is owed, changed if needed, saved, then marked as paid. */
export function Payroll({ me, go }) {
  const [month, setMonth] = useState(thisMonth);
  const { data: d, error, reload } = useLoad(`/payroll?month=${month}`);
  const [edit, setEdit] = useState(null);
  const [pay, setPay] = useState(null);
  const [slip, setSlip] = useState(null);
  if (!d) return <Loading error={error} />;
  return (
    <>
      <h2>Payroll</h2>
      <div className="card figures">
        <div className="figure"><span className="mut">Salaries for {monthName(d.month)}</span><b className="num">{rs(d.total)}</b></div>
        <div className="figure"><span className="mut">Paid so far</span><b className="num">{rs(d.paid)}</b></div>
        <div className="figure"><span className="mut">Still to pay</span><b className={`num ${d.total - d.paid ? "red" : ""}`}>{rs(d.total - d.paid)}</b></div>
        <div className="figure"><span className="mut">Staff on the sheet</span><b className="num">{d.rows.length}</b></div>
      </div>
      <div className="card">
        <div className="row filters"><label className="inline">Month<input type="month" aria-label="Month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
          {d.unset > 0 && <span className="mut">{d.unset} staff have no salary set. Set it with Edit on the <button className="linkish" onClick={() => go("Staff")}>Staff</button> page.</span>}</div>
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Name</th><th>Salary</th><th>Unpaid days</th><th>Deduction</th><th>Bonus</th><th>To pay</th><th></th><th></th></tr>
          {d.rows.map((r) => (
            <tr key={r.user_id}><td><b>{r.name}</b></td><td data-label="Salary">{rs(r.salary)}</td><td data-label="Unpaid days">{r.unpaid_days || 0}</td>
              <td data-label="Deduction">{rs(r.deduction)}</td><td data-label="Bonus">{rs(r.bonus)}</td><td data-label="To pay"><b>{rs(r.net)}</b></td>
              <td>{r.paid_on ? <span className="tag">Paid {nice(r.paid_on)}</span> : r.saved ? <span className="tag amb">Saved, not paid</span> : <span className="tag plain">From attendance</span>}</td>
              <td className="acts">{!r.paid_on && <button className="btn sm alt" onClick={() => setEdit(r)}>Change</button>} {!r.paid_on && <button className="btn sm" onClick={() => setPay(r)}>Mark as paid</button>} {r.saved && <button className="btn sm alt" onClick={() => setSlip(r)}>Slip</button>}</td></tr>))}
        </tbody></table></div>
        {!d.rows.length && <p className="mut">Nobody has a salary set yet. Open the Staff page, press Edit on a person and type their monthly salary.</p>}
        <p className="mut">An absent day takes off one day's pay and a half day takes off half. Approved leave is paid. Change the deduction if your school's rule is different.</p>
      </div>
      {edit && <Modal title={`${edit.name} · ${monthName(d.month)}`} onClose={() => setEdit(null)}>
        <p className="mut">Salary {rs(edit.salary)}. Attendance shows {days(edit.attendance.unpaid)} unpaid out of {edit.days}.</p>
        <Form button="Save" reset={false} onSubmit={async (f) => { await api("/payroll", { method: "POST", body: { month: d.month, user_id: edit.user_id, deduction: f.deduction, bonus: f.bonus || 0, note: f.note } }); await reload(); setEdit(null); }}>
          <div className="form"><Field label="Deduction (₹)" name="deduction" type="number" min="0" max={edit.salary} defaultValue={edit.deduction} /><Field label="Bonus or allowance (₹)" name="bonus" type="number" min="0" defaultValue={edit.bonus || ""} />
            <Field label="Note (shown on the slip)" name="note" defaultValue={edit.note} maxLength="200" /></div>
        </Form></Modal>}
      {pay && <Modal title={`Pay ${pay.name} ${rs(pay.net)}`} onClose={() => setPay(null)}>
        <p className="mut">This records that the salary has been paid. It does not move any money. After this the month cannot be changed.</p>
        <Form button="Mark as paid" reset={false} onSubmit={async (f) => {
          const id = pay.id || (await api("/payroll", { method: "POST", body: { month: d.month, user_id: pay.user_id } })).id;
          await api(`/payroll/${id}/pay`, { method: "POST", body: f }); await reload(); setPay(null);
        }}>
          <div className="form"><Field label="Date paid" name="paid_on" type="date" defaultValue={new Date().toLocaleDateString("en-CA")} max={new Date().toLocaleDateString("en-CA")} /><Field label="How it was paid" name="mode" options={["Bank transfer", "Cash", "Cheque", "UPI"]} /></div>
        </Form></Modal>}
      {slip && <Slip school={me.school} name={slip.name} role={slip.role} row={{ ...slip, month: d.month }} onClose={() => setSlip(null)} />}
    </>
  );
}
