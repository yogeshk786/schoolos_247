/* Exam seating, drawn as the room really is: the board and the teacher's table at the front, the door and windows in the walls,
   and rows of desks with a chair behind each seat. Every seat carries the student's enrolment number, the same one as on the hall ticket. */
import { useState } from "react";
import { api, useLoad, useAction, Modal, Loading, nice, byClass, classOf } from "./lib.jsx";
import { Face } from "./performance.jsx";

const letter = (row) => String.fromCharCode(64 + row);
const range = (n) => Array.from({ length: n }, (_, i) => i + 1);
const key = (row, pos) => `${row}-${pos}`;
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
/* A large room is drawn smaller on paper, so it always fits one A4 page turned sideways. */
const fit = (r) => Math.min(1, 1000 / (r.cols * (r.per_desk * 84 + 22) + 130), 640 / (r.rows * 76 + 130));
const usable = (r) => (r.rows * r.cols - r.missing.length) * r.per_desk;

/* One room from above. taken: who sits where. onSeat: a seat was pressed. onDesk: used while describing a room, to take desks out. */
export function Room({ room, taken = [], cls = "", picked, moving, onSeat, onDesk }) {
  const at = new Map(taken.map((t) => [key(t.row, t.pos), t]));
  const missing = new Set(room.missing);
  const seat = (row, pos) => {
    const s = at.get(key(row, pos));
    const chosen = picked && picked.row === row && picked.pos === pos;
    const name = `${letter(row)}${pos}`;
    const inside = <><span className="place">{s ? <><b>{s.enrolment_no || "-"}</b><small>{classOf(s)}</small></> : <small>{onDesk ? name : "Empty"}</small>}</span><i className="chair" /></>;
    const look = `seat ${s ? "" : "free"} ${chosen ? "picked" : ""} ${cls && s?.cls !== cls ? "dim" : ""} ${cls && s?.cls === cls ? "lit" : ""} ${moving && !chosen ? "target" : ""}`;
    if (!onSeat) return <span key={pos} className={look}>{inside}</span>;
    return <button key={pos} className={look} aria-pressed={Boolean(chosen)} title={`Seat ${name}`} aria-label={`Seat ${name}: ${s ? `${s.enrolment_no}, Class ${classOf(s)}${s.name ? `, ${s.name}` : ""}` : "empty"}`} onClick={() => onSeat({ row, pos, student: s || null })}>{inside}</button>;
  };
  return (
    <div className="roomwrap"><div className={`room door-${room.door}`} role="group" aria-label={`${room.name}, seen from above`}>
      <span className="door" aria-hidden="true"><span>Door</span></span>
      <span className="windows" aria-hidden="true">{range(Math.min(6, Math.max(2, room.rows - 1))).map((n) => <i key={n} />)}</span>
      <div className="roomfront"><span className="blackboard">Blackboard</span><span className="teacherdesk">Teacher</span></div>
      {range(room.rows).map((row) => (
        <div className="deskrow" key={row}><span className="rowname">{letter(row)}</span>
          {range(room.cols).map((d) => {
            const gone = missing.has(key(row, d));
            const seats = range(room.per_desk).map((k) => (d - 1) * room.per_desk + k);
            if (onDesk) return <button type="button" key={d} className={`desk ${gone ? "gone" : ""}`} aria-pressed={!gone} aria-label={`Desk ${d} in row ${letter(row)}: ${gone ? "not there" : "there"}`} onClick={() => onDesk(key(row, d))}>{gone ? <span className="nodesk">No desk</span> : seats.map((p) => seat(row, p))}</button>;
            return <div key={d} className={`desk ${gone ? "gone" : ""}`}>{!gone && seats.map((p) => seat(row, p))}</div>;
          })}
        </div>))}
    </div></div>
  );
}

/* Describing a room: how many rows and desks, where the door is, and which desks are not there. The drawing changes as it is filled in. */
function RoomForm({ room, onClose, onSaved }) {
  const [r, setR] = useState(room.id ? room : { name: "", rows: 6, cols: 4, per_desk: 1, door: "right", missing: [] });
  const { run, busy, notice } = useAction();
  const number = (k, max) => (e) => { const n = Math.max(1, Math.min(max, Number(e.target.value) || 1)); const next = { ...r, [k]: n }; setR({ ...next, missing: next.missing.filter((m) => { const [row, d] = m.split("-").map(Number); return row <= next.rows && d <= next.cols; }) }); };
  const toggle = (k) => setR((now) => ({ ...now, missing: now.missing.includes(k) ? now.missing.filter((m) => m !== k) : [...now.missing, k] }));
  return (
    <Modal title={room.id ? `Change ${room.name}` : "Add a room"} onClose={onClose}>
      <div className="form">
        <label>Room name<input value={r.name} maxLength="40" placeholder="Room 101" autoFocus onChange={(e) => setR({ ...r, name: e.target.value })} /></label>
        <label>Rows of desks, front to back<select value={r.rows} onChange={number("rows", 15)}>{range(15).map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <label>Desks in each row<select value={r.cols} onChange={number("cols", 12)}>{range(12).map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <label>Students at each desk<select value={r.per_desk} onChange={number("per_desk", 3)}><option value="1">1: single desks</option><option value="2">2: benches for two</option><option value="3">3: benches for three</option></select></label>
        <label>Door, as you face the board<select value={r.door} onChange={(e) => setR({ ...r, door: e.target.value })}><option value="right">On the right</option><option value="left">On the left</option></select></label>
      </div>
      <p className="mut">This is the room from above. Press a desk that is not there, or cannot be used, to take it out. <b>{plural(usable(r), "seat")}</b>.</p>
      <Room room={r} onDesk={toggle} />
      {notice}
      <div className="row"><button className="btn" disabled={busy || !r.name.trim()} onClick={() => run(async () => { await api(room.id ? `/seating/rooms/${room.id}` : "/seating/rooms", { method: room.id ? "PUT" : "POST", body: r }); await onSaved(); onClose(); })}>Save room</button>
        {room.id && <button className="btn alt" disabled={busy} onClick={() => { if (confirm(`Take ${room.name} off the list? Plans already made with it stay as they are.`)) run(async () => { await api(`/seating/rooms/${room.id}/delete`, { method: "POST" }); await onSaved(); onClose(); }); }}>Remove room</button>}</div>
    </Modal>
  );
}

/* A new plan: the exam, the classes that sit together, and the rooms. It says at once whether there are enough seats. */
function PlanForm({ d, onClose, onMade }) {
  const groups = [...new Map(d.exams.map((e) => [`${e.name}|${e.date}`, { name: e.name, date: e.date }])).entries()];
  const [exam, setExam] = useState(groups[0]?.[0] || "");
  const inExam = (k) => d.exams.filter((e) => `${e.name}|${e.date}` === k);
  const [classes, setClasses] = useState(() => inExam(groups[0]?.[0]).filter((e) => e.students).map((e) => e.id));
  const [rooms, setRooms] = useState(() => d.rooms.map((r) => r.id));
  const { run, busy, notice } = useAction();
  const flip = (set, id) => set((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  const students = inExam(exam).filter((e) => classes.includes(e.id)).reduce((t, e) => t + e.students, 0);
  const seats = d.rooms.filter((r) => rooms.includes(r.id)).reduce((t, r) => t + r.seats, 0);
  return (
    <Modal title="Make a seating plan" onClose={onClose}>
      <label>Exam<select value={exam} onChange={(e) => { setExam(e.target.value); setClasses(inExam(e.target.value).filter((x) => x.students).map((x) => x.id)); }}>{groups.map(([k, g]) => <option key={k} value={k}>{g.name} · {nice(g.date)}</option>)}</select></label>
      <fieldset className="picklist"><legend>Classes that sit together</legend><div className="scrollbox">
        {inExam(exam).map((e) => <label className="check" key={e.id}><input type="checkbox" checked={classes.includes(e.id)} onChange={() => flip(setClasses, e.id)} />Class {classOf(e)} <span className="mut">{plural(e.students, "student")}</span></label>)}</div></fieldset>
      <fieldset className="picklist"><legend>Rooms, filled in this order</legend><div className="scrollbox">
        {d.rooms.map((r) => <label className="check" key={r.id}><input type="checkbox" checked={rooms.includes(r.id)} onChange={() => flip(setRooms, r.id)} />{r.name} <span className="mut">{plural(r.seats, "seat")}</span></label>)}</div></fieldset>
      <p className={seats < students ? "err" : "ok"} role="status">{plural(students, "student")} and {plural(seats, "seat")}.{seats < students ? " Choose another room as well." : seats === students ? " Every seat is used." : ""}</p>
      {notice}
      <button className="btn" disabled={busy || !students || seats < students} onClick={() => run(async () => { const made = await api("/seating/plans", { method: "POST", body: { exam_ids: classes, room_ids: d.rooms.filter((r) => rooms.includes(r.id)).map((r) => r.id) } }); await onMade(made.id); })}>Arrange the seats</button>
      <p className="mut">Classmates are kept apart: nobody has someone from their own class beside, in front or behind, as far as the numbers allow. You can change any seat afterwards.</p>
    </Modal>
  );
}

const together = (c) => (c.beside + c.behind === 0 ? "No two classmates sit beside or behind one another."
  : `${[c.beside && `${plural(c.beside, "pair")} of classmates sit side by side`, c.behind && `${plural(c.behind, "pair")} one behind the other`].filter(Boolean).join(" and ")}. Another room, or another class in the same room, would part them.`);

function Plan({ id, go }) {
  const { data: d, error, reload } = useLoad(`/seating/plans/${id}`);
  const [roomId, setRoomId] = useState(null);
  const [cls, setCls] = useState("");
  const [picked, setPicked] = useState(null);
  const [moving, setMoving] = useState(false);
  const [query, setQuery] = useState("");
  const { run, busy, notice } = useAction();
  if (!d) return <Loading error={error} />;
  const room = d.rooms.find((r) => r.id === roomId) || d.rooms[0];
  const everyone = d.rooms.flatMap((r) => r.taken.map((s) => ({ ...s, room_id: r.id, room: r.name })));
  const classes = [...new Set(everyone.map((s) => s.cls))].sort(byClass);
  const who = picked && everyone.find((s) => s.room_id === picked.room_id && s.row === picked.row && s.pos === picked.pos);
  const find = (text) => {
    setQuery(text);
    const q = text.trim().toLowerCase();
    const hit = q.length > 1 && (everyone.find((s) => s.enrolment_no === q) || everyone.find((s) => s.enrolment_no.endsWith(q) || s.name.toLowerCase().includes(q)));
    if (hit) { setRoomId(hit.room_id); setPicked({ room_id: hit.room_id, row: hit.row, pos: hit.pos }); setMoving(false); }
  };
  const press = ({ row, pos }) => {
    const here = { room_id: room.id, row, pos };
    if (!moving) return setPicked(here);
    if (here.room_id === picked.room_id && row === picked.row && pos === picked.pos) return setMoving(false);
    return run(async () => { await api(`/seating/plans/${id}/move`, { method: "POST", body: { from: picked, to: here } }); await reload(); setPicked(here); setMoving(false); });
  };
  const act = (what, ask, after) => { if (confirm(ask)) run(async () => { await api(`/seating/plans/${id}/${what}`, { method: "POST" }); await after(); }); };
  return (
    <>
      <style>{"@media print{@page{size:A4 landscape;margin:10mm}}"}</style>
      <div className="noprint">
        <div className="row between"><h2>{d.title}</h2>
          <div className="row"><button className="btn alt" onClick={() => go("Seating")}>All plans</button><button className="btn" onClick={() => print()}>Print rooms and lists</button></div></div>
        <p className={d.clashes.beside + d.clashes.behind ? "mut" : "ok"}>{plural(everyone.length, "student")} in {plural(d.rooms.length, "room")}. {together(d.clashes)}</p>
        {d.unseated > 0 && <div className="card note amb"><p>{plural(d.unseated, "student")} joined after this plan was made and {d.unseated === 1 ? "has" : "have"} no seat.{d.edit && " Press Arrange again to seat everyone afresh."}</p></div>}
        {notice}
        <div className="card">
          <div className="row filters">
            <input className="find" type="search" aria-label="Find a student" placeholder="Find an enrolment number or name" value={query} onChange={(e) => find(e.target.value)} />
            <select aria-label="Show one class" className={cls ? "set" : ""} value={cls} onChange={(e) => setCls(e.target.value)}><option value="">Every class</option>{classes.map((c) => <option key={c} value={c}>Show only Class {c}</option>)}</select>
          </div>
          <div className="row tabs roomtabs">{d.rooms.map((r) => <button key={r.id} className={`btn sm ${r.id === room.id ? "" : "alt"}`} aria-pressed={r.id === room.id} onClick={() => setRoomId(r.id)}>{r.name} · {r.taken.length}</button>)}</div>
          {moving && <p className="ok" role="status">Now press the new seat, in this room or another. If somebody is sitting there, the two change places. <button className="linkish" onClick={() => setMoving(false)}>Stop</button></p>}
          <div className="seatcols">
            <Room room={room} taken={room.taken} cls={cls} picked={picked?.room_id === room.id ? picked : null} moving={moving} onSeat={press} />
            <div className="seatinfo" aria-live="polite">
              {who ? <><Face s={who} /><b className="num">{who.enrolment_no}</b><div>{who.name || <span className="mut">Name shown to their own teachers</span>}</div><div className="mut">Class {classOf(who)}<br />{who.room}, seat {who.seat}</div>
                {d.edit && !moving && <button className="btn sm" disabled={busy} onClick={() => setMoving(true)}>Move to another seat</button>}</>
                : <p className="mut">{picked ? `Seat ${letter(picked.row)}${picked.pos} is empty.` : "Press a seat to see who sits there."}</p>}
            </div>
          </div>
        </div>
        {d.edit && <div className="row"><button className="btn sm alt" disabled={busy} onClick={() => act("arrange", "Seat everyone again from the start? Changes you made by hand are lost.", async () => { setPicked(null); await reload(); })}>Arrange again</button>
          <button className="btn sm alt" disabled={busy} onClick={() => act("delete", `Delete the seating plan for ${d.title}? Hall tickets will no longer show a seat.`, async () => go("Seating"))}>Delete this plan</button></div>}
      </div>
      {/* On paper: each room as drawn, then a list for the door with a place to sign. */}
      <div className="printonly">{d.rooms.filter((r) => r.taken.length).map((r) => (
        <div key={r.id}>
          <section className="sheet" style={{ zoom: fit(r) }}><h2>{d.title} · {r.name}</h2><Room room={r} taken={r.taken} /></section>
          <section className="sheet"><h2>{d.title} · {r.name} · {plural(r.taken.length, "student")}</h2>
            <table><tbody><tr><th>Seat</th><th>Enrolment no.</th><th>Name</th><th>Class</th><th>Signature</th></tr>
              {[...r.taken].sort((a, b) => a.row - b.row || a.pos - b.pos).map((s) => <tr key={s.student_id}><td>{s.seat}</td><td><b>{s.enrolment_no}</b></td><td>{s.name}</td><td>{classOf(s)}</td><td /></tr>)}</tbody></table></section>
        </div>))}</div>
    </>
  );
}

export function Seating({ sub, go }) {
  const { data: d, error, reload } = useLoad("/seating");
  const [room, setRoom] = useState(null);
  const [making, setMaking] = useState(false);
  if (/^\d+$/.test(sub || "")) return <Plan key={sub} id={Number(sub)} go={(page, x) => { reload(); go(page, x); }} />;
  if (!d) return <Loading error={error} />;
  const ready = d.rooms.length > 0 && d.exams.length > 0;
  return (
    <>
      <div className="row between"><h2>Seating</h2>{d.edit && ready && <button className="btn" onClick={() => setMaking(true)}>Make a seating plan</button>}</div>
      <div className="card"><h3>Seating plans</h3>
        {d.plans.map((p) => <div className="row between item" key={p.id}><div><b>{p.title}</b> <span className="mut">{p.date && nice(p.date)}</span><div className="mut">{plural(p.students, "student")} · Classes {p.classes.join(", ")} · {p.rooms.join(", ")}</div></div><button className="btn sm" onClick={() => go("Seating", String(p.id))}>Open the plan</button></div>)}
        {!d.plans.length && <p className="mut">{!d.edit ? "No seating plan has been made yet." : !d.rooms.length ? "Start by adding the rooms where exams are held, below." : !d.exams.length ? "Create an exam on the Exams page first. Then its students can be seated here." : "Press Make a seating plan. It takes one step: choose the exam and the rooms."}</p>}
      </div>
      {(d.edit || d.rooms.length > 0) && <div className="card"><div className="row between"><h3>Exam rooms</h3>{d.edit && <button className="btn sm" onClick={() => setRoom({})}>Add a room</button>}</div>
        {d.rooms.map((r) => <div className="row between item" key={r.id}><div><b>{r.name}</b> <span className="tag plain">{plural(r.seats, "seat")}</span><div className="mut">{plural(r.rows, "row")} of {plural(r.cols, "desk")}{r.per_desk > 1 && `, ${r.per_desk} students at each`}{r.missing.length > 0 && ` · ${plural(r.missing.length, "desk")} not in use`}</div></div>{d.edit && <button className="btn sm alt" onClick={() => setRoom(r)}>See or change</button>}</div>)}
        {!d.rooms.length && <p className="mut">No rooms yet. Each room is described once and used for every exam.</p>}
      </div>}
      {room && <RoomForm room={room} onClose={() => setRoom(null)} onSaved={reload} />}
      {making && <PlanForm d={d} onClose={() => setMaking(false)} onMade={async (id) => { await reload(); setMaking(false); go("Seating", String(id)); }} />}
    </>
  );
}
