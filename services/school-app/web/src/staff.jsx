/* Staff: everyone who signs in for the school. One line each: who they are, what they can open, how to reach them. */
import { useState } from "react";
import { api, useLoad, useAction, Form, Field, Modal, Loading } from "./lib.jsx";
import { initials } from "./shell.jsx";
import { StaffAttendance, StaffLeave } from "./staffwork.jsx";

export const ROLE = { owner: "Owner", principal: "Principal", staff: "Office staff", teacher: "Teacher" };
const FILTERS = [["all", "Everyone"], ["teacher", "Teachers"], ["staff", "Office staff"], ["principal", "Principals"]];
const CAN = [
  ["owner", "Everything, including fees, settings and staff."],
  ["principal", "All that office staff do, and also classes and subjects, exams and results, messages to parents, imports and the activity log."],
  ["staff", "Students, payments received, admission enquiries, attendance and leave."],
  ["teacher", "Only their own classes: attendance, homework, marks and leave requests."],
];

function People({ me, tabs }) {
  const users = useLoad("/users");
  const { run, busy, notice } = useAction();
  const [given, setGiven] = useState(null);
  const [edit, setEdit] = useState(null);
  const [adding, setAdding] = useState(false);
  const [role, setRole] = useState("teacher");
  const [show, setShow] = useState("all");
  const [query, setQuery] = useState("");
  if (!users.data) return <Loading error={users.error} />;
  const active = users.data.filter((u) => u.active);
  const removed = users.data.filter((u) => !u.active);
  const count = (r) => (r === "all" ? active.length : active.filter((u) => u.role === r).length);
  const list = active.filter((u) => (show === "all" || u.role === show) && `${u.name} ${u.email} ${u.classes} ${u.phone} ${u.qualification}`.toLowerCase().includes(query.trim().toLowerCase()));
  const act = (path) => run(async () => { await api(path, { method: "POST" }); await users.reload(); });
  return (
    <>
      <div className="row between"><h2>Staff ({active.length})</h2>
        <button className="btn" onClick={() => setAdding(true)}>Add staff</button></div>
      {tabs}
      <div className="card">
        <div className="row between stafftools">
          <div className="row">{FILTERS.filter(([k]) => k === "all" || count(k)).map(([k, t]) =>
            <button key={k} className={`btn sm ${show === k ? "" : "alt"}`} aria-pressed={show === k} onClick={() => setShow(k)}>{t} · {count(k)}</button>)}</div>
          <input className="find" type="search" aria-label="Search staff" placeholder="Search by name, class or phone" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {notice}
        {list.map((u) => <div className="row item person" key={u.id}>
          <span className="avatar">{initials(u.name)}</span>
          <div className="about"><b>{u.name}</b><span className="tag plain">{ROLE[u.role]}</span>{u.id === me.user.id && <span className="tag off">You</span>}
            <div className="mut">{u.email}</div>
            <div className="traits">
              {u.role === "teacher" && <span className={u.classes ? "" : "missing"}>{u.classes ? `Classes ${u.classes}` : "No classes yet"}</span>}
              <span className={u.phone ? "" : "missing"}>{u.phone || "No WhatsApp number"}</span>
              {u.qualification && <span>{u.qualification}</span>}
              <span className={u.salary ? "" : "missing"}>{u.salary ? "Salary set" : "No salary set"}</span>
            </div></div>
          <div className="row">
            <button className="btn sm alt" onClick={() => setEdit(u)}>Edit</button>
            {u.id !== me.user.id && <button className="btn sm alt" disabled={busy} onClick={() => run(async () => { setGiven({ name: u.name, ...(await api(`/users/${u.id}/reset-password`, { method: "POST" })) }); })}>New password</button>}
            {u.role !== "owner" && <button className="btn sm alt" disabled={busy} onClick={() => act(`/users/${u.id}/disable`)}>Remove</button>}
          </div></div>)}
        {!list.length && <p className="mut">Nobody matches. Clear the search or choose Everyone.</p>}
        {removed.length > 0 && <details><summary>Removed logins ({removed.length})</summary>
          <p className="mut">They can no longer sign in. Their past work stays in the records.</p>
          {removed.map((u) => <div className="row item person" key={u.id}>
            <span className="avatar off">{initials(u.name)}</span>
            <div className="about"><b>{u.name}</b><span className="tag off">{ROLE[u.role]}</span><div className="mut">{u.email}</div></div>
            <button className="btn sm alt" disabled={busy} onClick={() => act(`/users/${u.id}/enable`)}>Restore</button></div>)}</details>}
      </div>

      <div className="card"><h3>What each role can open</h3>
        {CAN.map(([r, what]) => <div className="row item can" key={r}><span className="tag plain">{ROLE[r]}</span><span>{what}</span></div>)}
      </div>

      {adding && <Modal title="Add staff" onClose={() => setAdding(false)}>
        <p className="mut">They sign in at the same page as you, with this email and password. They can change the password themselves by pressing their name at the top of the screen.</p>
        <Form button="Add login" onSubmit={async (f) => { await api("/users", { method: "POST", body: f }); await users.reload(); return "Added. You can add another, or press Close."; }}>
          <div className="form"><Field label="Name" name="name" required /><Field label="Email" name="email" type="email" required />
            <Field label="Password (8+ characters)" name="password" type="password" minLength="8" autoComplete="new-password" required />
            <Field label="Role" name="role" value={role} onChange={(e) => setRole(e.target.value)} options={["teacher", "staff", "principal"].map((r) => [r, ROLE[r]])} />
            {role === "teacher" && <Field label="Classes (for example 5-A, 6)" name="classes" />}
            <Field label="WhatsApp number (for reminders)" name="phone" inputMode="tel" /><Field label="Qualification (optional)" name="qualification" placeholder="B.Ed, M.Sc" /></div>
          <p className="mut">{CAN.find(([r]) => r === role)[1]}</p>
        </Form></Modal>}

      {edit && <Modal title={`Edit ${edit.name}`} onClose={() => setEdit(null)}>
        <Form button="Save" reset={false} onSubmit={async (f) => {
          if (edit.role === "teacher") await api(`/users/${edit.id}/classes`, { method: "PUT", body: { classes: f.classes } });
          await api(`/users/${edit.id}/profile`, { method: "PUT", body: { phone: f.phone, qualification: f.qualification } });
          if (Number(f.salary || 0) !== edit.salary) await api(`/users/${edit.id}/salary`, { method: "PUT", body: { salary: Number(f.salary || 0) } });
          await users.reload(); return "Saved."; }}>
          <div className="form">
            {edit.role === "teacher" && <Field label="Classes (for example 5-A, 6)" name="classes" defaultValue={edit.classes} />}
            <Field label="WhatsApp number (for reminders)" name="phone" inputMode="tel" defaultValue={edit.phone} />
            <Field label="Qualification" name="qualification" defaultValue={edit.qualification} placeholder="B.Ed, M.Sc" maxLength="120" />
            <Field label="Monthly salary (₹), for Payroll" name="salary" type="number" min="0" inputMode="numeric" defaultValue={edit.salary || ""} /></div>
        </Form></Modal>}

      {given && <Modal title={`New password for ${given.name}`} onClose={() => setGiven(null)}>
        <p>Temporary password:</p><p className="num" style={{ userSelect: "all" }}>{given.password}</p>
        <p>Tell {given.name} in person or by phone. They will be asked to choose their own password when they sign in.</p>
        <p className="mut">It is shown only this once. Their old password no longer works, and they have been signed out everywhere.</p></Modal>}
    </>
  );
}

/* The Staff page. The owner sees everything; the principal sees attendance and leave, not logins or salaries. */
export function Staff({ me }) {
  const names = [me.can.setup && ["people", "People and logins"], me.can.team && ["attendance", "Attendance"], me.can.team && ["leave", "Leave"]].filter(Boolean);
  const [tab, setTab] = useState(names[0][0]);
  const tabs = names.length > 1 && <div className="row noprint tabs">{names.map(([key, label]) => <button key={key} className={`btn sm ${tab === key ? "" : "alt"}`} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}</div>;
  if (tab === "people") return <People me={me} tabs={tabs} />;
  return <><h2>Staff</h2>{tabs}{tab === "attendance" ? <StaffAttendance /> : <StaffLeave me={me} />}</>;
}
