/* The timetable. Periods run down the side and days across the top. The owner or principal fills it in one box at a time;
   teachers see their own week, and parents see their child's. */
import { SubjectField } from "./pick.jsx";
import { useState } from "react";
import { api, useLoad, useAction, usePhone, Form, Field, Modal, Loading, byClass, classOf, clock } from "./lib.jsx";
import { Pills, useTime } from "./phone.jsx";

export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hours = (p) => (p.starts && p.ends ? `${p.starts} to ${p.ends}` : "");

/* A phone shows one day at a time, starting with today, and marks the period going on now. */
function OneDay({ periods, days, cell, onPick, free }) {
  const time = useTime();
  const now = new Date().getDay(); // 1 is Monday, as in days
  const [day, setDay] = useState(now >= 1 && now <= days.length ? now : 1);
  return (
    <div className="noprint">
      <Pills fit label="Day" value={day} onPick={setDay} items={days.map((d, i) => [i + 1, d.slice(0, 3)])} />
      {periods.map((p) => {
        const c = p.is_break ? null : cell(day, p.slot);
        const going = day === now && p.starts && p.starts <= time && time < p.ends;
        const inside = <><span className="at">{p.starts ? <>{clock(p.starts)}<small>{clock(p.ends)}</small></> : p.label}</span>
          <span className="go-text"><b>{c ? c.top : p.is_break ? p.label : free}</b>{c?.sub && <small>{c.sub}</small>}</span>{going && <span className="tag plain">Now</span>}</>;
        const look = `period-line ${p.is_break ? "break" : c ? "" : "free"} ${going ? "now" : ""}`;
        return onPick && !p.is_break ? <button type="button" key={p.slot} className={look} aria-label={`${days[day - 1]}, period ${p.label}${c ? `: ${c.top}` : ": empty"}`} onClick={() => onPick(day, p)}>{inside}</button> : <div key={p.slot} className={look}>{inside}</div>;
      })}
    </div>
  );
}

/* cell(day, slot) gives what to show in a box, or nothing. With onPick, every box is a button. */
export function Week({ periods, days, cell, onPick, free = "Nothing written" }) {
  const phone = usePhone();
  return (
    <>{phone && <OneDay periods={periods} days={days} cell={cell} onPick={onPick} free={free} />}
    <div className={`wrap ${phone ? "printonly" : ""}`}><table className="week"><tbody>
      <tr><th>Period</th>{days.map((d) => <th key={d}>{d}</th>)}</tr>
      {periods.map((p) => (p.is_break
        ? <tr key={p.slot} className="break"><td><b>{p.label}</b><small>{hours(p)}</small></td><td colSpan={days.length}>{p.label}</td></tr>
        : <tr key={p.slot}><td><b>{p.label}</b><small>{hours(p)}</small></td>
          {days.map((d, i) => {
            const c = cell(i + 1, p.slot);
            const inside = c ? <><b>{c.top}</b><small>{c.sub}</small></> : null;
            return <td key={d}>{onPick ? <button className={`slot ${c ? "" : "empty"}`} aria-label={`${d}, period ${p.label}${c ? `: ${c.top}` : ": empty"}`} onClick={() => onPick(i + 1, p)}>{inside || "Add"}</button> : inside && <span className="slot">{inside}</span>}</td>;
          })}</tr>))}
    </tbody></table></div></>
  );
}

/* The school's own periods and timings. */
function Periods({ periods, onClose, onSaved }) {
  const [rows, setRows] = useState(periods.map((p) => ({ ...p })));
  const { run, busy, notice } = useAction();
  const change = (i, key, value) => setRows(rows.map((r, n) => (n === i ? { ...r, [key]: value } : r)));
  return (
    <Modal title="Periods and timings" onClose={onClose}>
      <p className="mut">These are the same for every class. Tick Break for assembly, recess or lunch. Removing a period also removes what was written in it.</p>
      {rows.map((r, i) => (
        <div className="row period" key={i}>
          <input aria-label={`Name of period ${i + 1}`} value={r.label} maxLength="20" onChange={(e) => change(i, "label", e.target.value)} />
          <input aria-label={`Period ${i + 1} starts`} type="time" value={r.starts} onChange={(e) => change(i, "starts", e.target.value)} />
          <input aria-label={`Period ${i + 1} ends`} type="time" value={r.ends} onChange={(e) => change(i, "ends", e.target.value)} />
          <label className="check"><input type="checkbox" checked={r.is_break} onChange={(e) => change(i, "is_break", e.target.checked)} />Break</label>
          <button className="btn sm alt" aria-label={`Remove period ${i + 1}`} onClick={() => setRows(rows.filter((_, n) => n !== i))}>Remove</button>
        </div>))}
      {notice}
      <div className="row">
        <button className="btn alt" disabled={rows.length >= 14} onClick={() => setRows([...rows, { label: String(rows.filter((r) => !r.is_break).length + 1), starts: rows.at(-1)?.ends || "", ends: "", is_break: false }])}>Add a period</button>
        <button className="btn" disabled={busy || !rows.length} onClick={() => run(async () => { await api("/timetable/periods", { method: "PUT", body: { periods: rows } }); await onSaved(); onClose(); })}>Save periods</button>
      </div>
    </Modal>
  );
}

function ClassWeek({ me }) {
  const structure = useLoad("/structure");
  const [chosen, setChosen] = useState("");
  const [editing, setEditing] = useState(null);
  const [periods, setPeriods] = useState(false);
  const [from, setFrom] = useState("1");
  const { run, busy, notice } = useAction();
  const classes = (structure.data?.classes || []).map((c) => ({ ...c, name: classOf(c) })).sort((a, b) => byClass(a.name, b.name));
  const current = classes.find((c) => c.name === chosen) || classes[0];
  const week = useLoad(current ? `/timetable?cls=${encodeURIComponent(current.cls)}&section=${encodeURIComponent(current.section)}` : "/timetable/mine");
  if (!structure.data || !week.data) return <Loading error={structure.error || week.error} />;
  if (!current) return <><h2>Timetable</h2><div className="card"><p className="mut">Add your classes in Settings first. Then each class gets its own timetable here.</p></div></>;
  const d = week.data;
  const edit = me.can.structure;
  const at = (day, slot) => d.cells.find((c) => c.day === day && c.period === slot);
  const where = { cls: current.cls, section: current.section };
  return (
    <>
      <div className="row between"><h2>Timetable</h2>
        <div className="row noprint">
          {edit && <button className="btn alt" onClick={() => setPeriods(true)}>Periods and timings</button>}
          <button className="btn alt" onClick={() => print()}>Print</button>
        </div></div>
      <div className="card">
        <div className="row filters noprint">
          <select aria-label="Class" value={current.name} onChange={(e) => setChosen(e.target.value)}>{classes.map((c) => <option key={c.name} value={c.name}>Class {c.name}</option>)}</select>
          {edit && <span className="mut">Press any box to write the subject and teacher.</span>}
        </div>
        <h3 className="printonly">Class {current.name}</h3>
        {d.standard && edit && <p className="mut noprint">This is a standard school day. Press Periods and timings to set your own.</p>}
        <Week periods={d.periods} days={d.days} cell={(day, slot) => { const c = at(day, slot); return c && { top: c.subject, sub: c.teacher || "No teacher yet" }; }} onPick={edit ? (day, period) => setEditing({ day, period }) : undefined} />
        {notice}
        {edit && d.cells.length > 0 && <div className="row noprint copyday">
          <span className="mut">Same every day?</span>
          <select aria-label="Day to copy" value={from} onChange={(e) => setFrom(e.target.value)}>{d.days.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}</select>
          <button className="btn sm alt" disabled={busy} onClick={() => run(async () => {
            const r = await api("/timetable/copy-day", { method: "POST", body: { ...where, day: Number(from) } });
            await week.reload();
            return `Filled ${r.copied} empty box(es) on the other days.${r.skipped ? ` ${r.skipped} left empty because the teacher is busy then.` : ""}`;
          })}>Copy it to the empty boxes of the other days</button>
        </div>}
      </div>
      {editing && (() => {
        const now = at(editing.day, editing.period.slot);
        return (
          <Modal title={`Class ${current.name} · ${d.days[editing.day - 1]} · period ${editing.period.label}`} onClose={() => setEditing(null)}>
            <Form button="Save" reset={false} onSubmit={async (f) => { await api("/timetable/cell", { method: "PUT", body: { ...where, day: editing.day, period: editing.period.slot, subject: f.subject, user_id: f.user_id ? Number(f.user_id) : null } }); await week.reload(); setEditing(null); }}>
              <div className="form">
                <SubjectField start={now?.subject || ""} required />
                <Field label="Teacher" name="user_id" defaultValue={now?.user_id || ""} options={[["", "No teacher yet"], ...d.teachers.map((t) => [t.id, t.name])]} />
              </div>
            </Form>
            {now && <button className="btn alt" onClick={async () => { await api("/timetable/cell", { method: "PUT", body: { ...where, day: editing.day, period: editing.period.slot, subject: "" } }); await week.reload(); setEditing(null); }}>Clear this period</button>}
          </Modal>
        );
      })()}
      {periods && <Periods periods={d.periods} onClose={() => setPeriods(false)} onSaved={week.reload} />}
    </>
  );
}

function Mine() {
  const phone = usePhone();
  const { data: d, error } = useLoad("/timetable/mine");
  const print_ = <button className="btn alt noprint" onClick={() => print()}>Print</button>;
  if (!d) return <Loading error={error} />;
  return (
    <>
      <div className="row between"><h2>My timetable</h2>{!phone && print_}</div>
      <div className="card">
        {!d.cells.length && <p className="mut">You are not on the timetable yet. The school office fills it in.</p>}
        <Week free="Free" periods={d.periods} days={d.days} cell={(day, slot) => { const c = d.cells.find((x) => x.day === day && x.period === slot); return c && { top: `Class ${classOf(c)}`, sub: c.subject }; }} />
      </div>
      {phone && print_}
    </>
  );
}

export const Timetable = ({ me }) => (me.user.role === "teacher" ? <Mine /> : <ClassWeek me={me} />);
