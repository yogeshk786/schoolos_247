/* What a parent sees, designed for a phone. */
import { Face } from "./performance.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { ReportCard } from "./report.jsx";
import { Week, DAYS } from "./timetable.jsx";
import { ChildEvents } from "./events.jsx";
import { ParentThreads, UnreadReplies } from "./threads.jsx";
import { ChildTests } from "./quizzes.jsx";
import { ChildStore } from "./store.jsx";
import { api, useRoute, Form, Field, Modal, Loading, Logo, Splash, rs, nice, dayOf, timeOf, classOf, Files, FileField, toUpload, startLive, stopLive, onLive, useOnline } from "./lib.jsx";
import { Icon, initials } from "./shell.jsx";

function SignIn({ onDone }) {
  const [first, setFirst] = useState(false);
  return (
    <div className="narrow"><div className="row"><Logo /><h2 style={{ margin: 0 }}>School247 for parents</h2></div><br /><div className="card">
      <h3>{first ? "Set up your login" : "Sign in"}</h3>
      <Form key={String(first)} reset={false} button={first ? "Create login" : "Sign in"} onSubmit={async (f) => { await api(`/parent/${first ? "activate" : "login"}`, { method: "POST", body: f }); await onDone(); }}>
        <Field label="Your mobile number" name="phone" inputMode="tel" autoComplete="username" required />
        {first && <Field label="Code from the school" name="code" autoComplete="one-time-code" required />}
        <Field label={first ? "Choose a password (8 or more characters)" : "Password"} name="password" type="password" minLength="8" autoComplete={first ? "new-password" : "current-password"} required />
      </Form>
    </div>
    <button className="btn alt" onClick={() => setFirst(!first)}>{first ? "I already have a login" : "I have a code from the school"}</button>
    <p className="mut">Forgot your password? Ask the school for a new code.</p></div>
  );
}

const Home = ({ d, go }) => {
  const present = d.attendance.filter((a) => a.status === "present" || a.status === "late").length;
  const tile = (icon, title, value, sub, to) => <button className="card tile stat" style={{ flexDirection: "row", alignItems: "flex-start" }} onClick={() => go(to)}><span className="tile"><span className="mut">{title}</span><span className="num">{value}</span><span className="mut">{sub}</span></span><Icon name={icon} /></button>;
  const urgent = d.notices.filter((n) => n.urgent && !n.read);
  return (
    <>
    {urgent.map((n) => <button className="card urgent" key={n.id} onClick={() => go("Notices")}><b>Urgent: {n.title}</b><span className="pre">{n.body}</span></button>)}
    <div className="grid">
      {tile("Attendance", "Attendance", d.attendance.length ? `${Math.round((present / d.attendance.length) * 100)}%` : "–", `${present} of ${d.attendance.length} days`, "Attendance")}
      {tile("money", "Fees pending", rs(d.fees.balance), d.fees.balance ? "Tap for details" : d.fees.charged ? "All paid" : "No fees added yet", "Fees")}
      {tile("Homework", "Homework", d.homework.length, d.homework[0]?.title || "Nothing yet", "Homework")}
      {tile("Exams", d.datesheet.length ? "Exams coming" : "Results", d.datesheet.length ? d.datesheet[0].papers.length : d.results.length,
        d.datesheet.length ? `${d.datesheet[0].name}: first paper ${dayOf(d.datesheet[0].papers[0].paper_date)}` : d.results[0]?.name || "Nothing published", "Results")}
    </div>
    </>
  );
};

/* A month at a glance: green for present, red for absent, amber for late or on leave. */
function Calendar({ days }) {
  const months = [...new Set(days.map((a) => a.date.slice(0, 7)))].sort().reverse();
  const [month, setMonth] = useState(months[0]);
  if (!days.length) return <div className="card"><p className="mut">No attendance recorded yet.</p></div>;
  const at = months.indexOf(month);
  const [y, m] = month.split("-").map(Number);
  const blanks = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const by = Object.fromEntries(days.map((a) => [a.date, a.status]));
  const marked = days.filter((a) => a.date.startsWith(month));
  const present = marked.filter((a) => a.status === "present" || a.status === "late").length;
  return (
    <div className="card">
      <div className="row between"><h3 style={{ margin: 0 }}>{new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })}</h3>
        <span className="row"><button className="btn sm alt" disabled={at >= months.length - 1} onClick={() => setMonth(months[at + 1])}>Earlier</button><button className="btn sm alt" disabled={at <= 0} onClick={() => setMonth(months[at - 1])}>Later</button></span></div>
      <p className="mut">Present on {present} of {marked.length} days marked.</p>
      <div className="cal" role="table" aria-label="Attendance calendar">
        {["S", "M", "T", "W", "T", "F", "S"].map((w, i) => <span className="wd" key={i}>{w}</span>)}
        {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} />)}
        {Array.from({ length }, (_, i) => { const date = `${month}-${String(i + 1).padStart(2, "0")}`; const st = by[date];
          return <span key={date} className={`day ${st || ""}`} title={st ? `${nice(date)}: ${st}` : nice(date)}>{i + 1}</span>; })}
      </div>
      <div className="row legend"><span className="day present">1</span> Present <span className="day absent">1</span> Absent <span className="day late">1</span> Late or on leave</div>
    </div>
  );
}

function Fees({ d, school, child }) {
  const upi = school.upi_id && d.fees.balance > 0 && `upi://pay?pa=${encodeURIComponent(school.upi_id)}&pn=${encodeURIComponent(school.name)}&am=${d.fees.balance}&cu=INR&tn=${encodeURIComponent("Fees " + child.name)}`;
  return (
    <>
      <div className="card"><div className="num">{rs(d.fees.balance)}</div><div className="mut">pending</div>
        {upi && <p><a className="btn" href={upi}>Pay with UPI</a><br /><span className="mut">The school confirms your payment with a receipt.</span></p>}</div>
      <div className="card"><h3>Fees</h3>{d.fees.lines.map((l, i) => <div className="item" key={i}><b>{l.title}</b><div>{rs(l.net)} · {l.open ? `${rs(l.open)} due ${nice(l.due_date)}` : "Paid"}</div></div>)}{!d.fees.lines.length && <p className="mut">The school has not added any fees yet.</p>}</div>
      <div className="card"><h3>Receipts</h3>{d.fees.payments.map((p) => <div className="item" key={p.receipt_no}><b>Receipt #{p.receipt_no}</b><div>{nice(p.date)} · {p.mode} · {rs(p.amount)}</div></div>)}{!d.fees.payments.length && <p className="mut">No payments yet.</p>}
        <button className="btn alt noprint" onClick={() => window.print()}>Print or save as PDF</button></div>
    </>
  );
}

function Results({ d, school, child }) {
  const [open, setOpen] = useState(null);
  const shown = open !== null && d.results[open];
  return (
    <>
      {d.datesheet.map((e) => <div className="card" key={e.name}><h3>{e.name}: date sheet</h3>{e.seat && <p><span className="tag plain">{e.seat.room}</span> <b>Seat {e.seat.seat}</b></p>}
        {e.papers.map((p) => <div className="item" key={p.subject}><b>{p.subject}</b><div>{dayOf(p.paper_date)}{timeOf(p) && ` · ${timeOf(p)}`}</div></div>)}</div>)}
      {d.results.map((r, i) => <div className="card" key={r.name + r.date}><div className="row between"><h3>{r.name}</h3><span className="tag plain">Grade {r.grade}</span></div>
        <div className="mut">{nice(r.date)} · {r.total} of {r.max} ({r.percent}%)</div>
        <table><tbody>{r.subjects.map((s) => <tr key={s.subject}><td>{s.subject}</td><td>{s.absent ? "Absent" : s.score ?? "–"} / {s.max_marks}</td></tr>)}</tbody></table>
        <button className="btn alt" onClick={() => setOpen(i)}>Report card</button></div>)}
      {!d.results.length && <p className="mut">No results have been published yet.</p>}
      {shown && <Modal title="Report card" onClose={() => setOpen(null)}>
        <p className="noprint"><button className="btn" onClick={() => window.print()}>Print or save as PDF</button></p>
        <ReportCard school={school} exam={shown} since={shown.since} c={{ ...shown, ...d.student, name: child.name, cls: child.cls, section: child.section }} />
      </Modal>}
    </>
  );
}

const LEAVE = { pending: "Waiting", approved: "Approved", rejected: "Not approved", clarify: "School asked for details" };
const Leave = ({ d, child, today, reload }) => (
  <>
    <div className="card"><h3>Ask for leave</h3>
      <Form button="Send to school" onSubmit={async ({ file, ...f }) => { const note = await toUpload(file); await api(`/parent/children/${child.id}/leave`, { method: "POST", body: note ? { ...f, file: note } : f }); await reload(); return "Sent."; }}>
        <Field label="From" name="from_date" type="date" min={today} defaultValue={today} required /><Field label="To" name="to_date" type="date" min={today} defaultValue={today} required />
        <Field label="Reason" name="reason" required />
        <FileField label="Medical note or letter: PDF or photo (optional)" />
      </Form></div>
    {d.leave.map((l) => <div className="card" key={l.id}><div className="row between"><b>{nice(l.from_date)}{l.to_date !== l.from_date && ` to ${nice(l.to_date)}`}</b><span className="tag amb">{LEAVE[l.status]}</span></div>
      <div>{l.reason}</div><Files list={l.files} parent />{l.decision_note && <div className="mut">School: {l.decision_note}</div>}</div>)}
  </>
);

/* A phone that can install the app says so by itself; this offers it once, on Home, and can be put away for good. */
function InstallHint() {
  const [offer, setOffer] = useState(null);
  const [hidden, setHidden] = useState(() => localStorage.getItem("school247-install") === "no" || matchMedia("(display-mode: standalone)").matches);
  useEffect(() => { const ready = (e) => { e.preventDefault(); setOffer(e); }; addEventListener("beforeinstallprompt", ready); return () => removeEventListener("beforeinstallprompt", ready); }, []);
  if (hidden) return null;
  const away = () => { localStorage.setItem("school247-install", "no"); setHidden(true); };
  return (
    <div className="card note"><b>Keep School247 on your phone</b>
      <p className="mut">{offer ? "Add it to your home screen and open it like any other app." : "Open your browser's menu and choose Add to Home screen. It then opens like any other app."}</p>
      <div className="row">{offer && <button className="btn sm" onClick={async () => { offer.prompt(); await offer.userChoice; away(); }}>Add to home screen</button>}<button className="btn sm alt" onClick={away}>Not now</button></div>
    </div>
  );
}

const PAGES = ["Home", "Events", "Attendance", "Homework", "Timetable", "Results", "Tests", "Fees", "Store", "Notices", "Messages", "Leave", "Alerts"];

function Child({ child, me, page, go }) {
  const [d, setData] = useState(null);
  const [error, setError] = useState("");
  const reload = useCallback(() => api(`/parent/children/${child.id}`).then(setData).catch((e) => setError(e.message)), [child.id]);
  useEffect(() => { reload(); }, [reload]);
  // The school marked attendance, set homework, took a payment or published a result: it shows here by itself.
  useEffect(() => onLive(() => api(`/parent/children/${child.id}`).then(setData).catch(() => {})), [child.id]);
  useEffect(() => { if (page === "Notices") api("/parent/notices/read", { method: "POST" }).catch(() => {}); }, [page]);
  if (!d) return <Loading error={error} />;
  if (page === "Home") return <><Home d={d} go={go} /><InstallHint /></>;
  if (page === "Events") return <ChildEvents d={d} child={child} on={me.assistant} go={go} />;
  if (page === "Fees") return <Fees d={d} school={me.school} child={child} />;
  if (page === "Results") return <Results d={d} school={me.school} child={child} />;
  if (page === "Leave") return <Leave d={d} child={child} today={me.today} reload={reload} />;
  if (page === "Attendance") return <Calendar days={d.attendance} />;
  if (page === "Tests") return <ChildTests child={child} />;
  if (page === "Store") return <ChildStore child={child} onOrdered={reload} />;
  if (page === "Timetable") return <div className="card">{d.timetable.cells.length ? <Week periods={d.timetable.periods} days={DAYS} cell={(day, slot) => { const c = d.timetable.cells.find((x) => x.day === day && x.period === slot); return c && { top: c.subject, sub: c.teacher || "" }; }} /> : <p className="mut">The school has not put up this class's timetable yet.</p>}</div>;
  if (page === "Homework") return <>{d.homework.map((h) => <div className="card" key={h.id}><b>{h.subject}: {h.title}</b><div className="pre">{h.details}</div><Files list={h.files} parent /><div className="mut">Due {nice(h.due_date)}</div></div>)}{!d.homework.length && <p className="mut">No homework.</p>}
    {d.syllabus.length > 0 && <div className="card"><h3>What has been taught</h3>{d.syllabus.map((s) => <div className="item" key={s.subject}><div className="row between"><b>{s.subject}</b><span className="mut">{s.done} of {s.total} topics</span></div>
      <div className="bar"><i style={{ width: `${s.total ? (s.done / s.total) * 100 : 0}%` }} /></div>
      <div className="mut">{[s.last && `Last taught: ${s.last}`, s.next && `Next: ${s.next}`].filter(Boolean).join(" · ")}</div></div>)}</div>}</>;
  return <>{d.notices.map((n) => <div className={`card ${n.urgent ? "urgent" : ""}`} key={n.id}><b>{n.urgent && "Urgent: "}{n.title}</b><div className="pre">{n.body}</div><Files list={n.files} parent /></div>)}{!d.notices.length && <p className="mut">No notices.</p>}</>;
}

export function Parent() {
  const [me, setMe] = useState(undefined);
  const route = useRoute();
  const page = PAGES.includes(route.page) ? route.page : "Home";
  const go = route.go;
  const [childId, setChildId] = useState(null);
  const load = useCallback(() => api("/parent/me").then(setMe).catch(() => setMe(null)), []);
  useEffect(() => { load(); }, [load]);
  const last = useRef(page);
  useEffect(() => { if (last.current === "Alerts" && page !== "Alerts") load(); last.current = page; }, [page, load]);
  const signedIn = Boolean(me);
  const online = useOnline();
  useEffect(() => { if (signedIn) startLive("/parent/live"); else stopLive(); }, [signedIn]);
  useEffect(() => onLive(() => api("/parent/me").then(setMe).catch(() => {})), []);
  useEffect(() => { if (signedIn && page === "Alerts") api("/parent/notifications/read", { method: "POST" }).catch(() => {}); }, [signedIn, page]);
  if (me === undefined) return <Splash />;
  if (me === null) return <SignIn onDone={load} />;
  const child = me.children.find((c) => c.id === childId) || me.children[0];
  const unread = me.notifications.filter((n) => !n.read_at).length;
  return (
    <>
      <header><div className="row"><span className="avatar">{initials(me.school.name)}</span><b>{me.school.name}</b></div><div className="row">{me.name}<button className="btn sm alt" onClick={async () => { await api("/parent/logout", { method: "POST" }); setMe(null); go("Home"); }}>Sign out</button></div></header>
      {!online && <div className="offline" role="status">No connection. This will catch up by itself when the connection is back.</div>}
      <nav>{PAGES.map((n) => <button key={n} className={n === page ? "on" : ""} onClick={() => go(n)}>{n}{n === "Alerts" && unread > 0 && ` (${unread})`}{n === "Messages" && <UnreadReplies />}</button>)}</nav>
      <main>
        {me.children.length > 1 && <div className="row">{me.children.map((c) => <button key={c.id} className={`btn sm ${c.id === child.id ? "" : "alt"}`} onClick={() => setChildId(c.id)}>{c.name}</button>)}</div>}
        {!child && <p>No child is linked to your login. Please contact the school.</p>}
        {child && page !== "Messages" && <div className="childhead"><Face s={child} parent /><div><h2>{child.name} · Class {classOf(child)}</h2>{child.enrolment_no && <span className="mut">Enrolment no. {child.enrolment_no}</span>}</div></div>}
        {page === "Messages" ? <ParentThreads me={me} /> : page === "Alerts" ? <div className="card">{me.notifications.map((n) => <div className="item" key={n.id}>{n.read_at ? n.title : <b>{n.title}</b>}<div className="mut">{me.children.find((c) => c.id === n.student_id)?.name} · {new Date(n.created_at).toLocaleString("en-IN")}</div></div>)}{!me.notifications.length && <p className="mut">No alerts yet.</p>}</div>
          : child && <Child key={child.id} child={child} me={me} page={page} go={go} />}
      </main>
    </>
  );
}
