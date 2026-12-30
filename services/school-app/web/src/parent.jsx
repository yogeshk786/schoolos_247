/* What a parent sees, designed for a phone. */
import { Face } from "./performance.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { ReportCard } from "./report.jsx";
import { Week, DAYS } from "./timetable.jsx";
import { ChildEvents } from "./events.jsx";
import { ParentThreads, useUnread } from "./threads.jsx";
import { ChildTests } from "./quizzes.jsx";
import { ChildStore } from "./store.jsx";
import { Bar, Badge, Tabs, Go, Block, Shortcuts, DayStrip, Compose, Said, Due, nextDay, useTime } from "./phone.jsx";
import { DarkRow } from "./shell.jsx";
import { api, useRoute, usePhone, Form, Field, Modal, Loading, Logo, Splash, rs, nice, dayOf, timeOf, classOf, Files, FileField, toUpload, startLive, stopLive, onLive, useOnline } from "./lib.jsx";
import { Icon, initials } from "./icons.jsx";

function SignIn({ onDone }) {
  const [first, setFirst] = useState(false);
  return (
    <div className="narrow signin"><div className="row"><Logo /><h2 style={{ margin: 0 }}>School247 for parents</h2></div><br /><div className="card">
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

const upiLink = (d, school, child) => school.upi_id && d.fees.balance > 0 && `upi://pay?pa=${encodeURIComponent(school.upi_id)}&pn=${encodeURIComponent(school.name)}&am=${d.fees.balance}&cu=INR&tn=${encodeURIComponent("Fees " + child.name)}`;
const share = (d) => { const came = d.attendance.filter((a) => a.status === "present" || a.status === "late").length; return { came, days: d.attendance.length, percent: d.attendance.length ? Math.round((came / d.attendance.length) * 100) : null }; };

/* Whether the child is at school today, in words. */
const TODAY = { present: ["ok", "check", "At school today"], late: ["amb", "Pending fees", "Came late today"], absent: ["red", "Leave", "Marked absent today"], excused: ["amb", "Leave", "On leave today"] };
function todayLine(d, today) {
  const mark = d.attendance.find((a) => a.date === today)?.status;
  if (mark) return TODAY[mark];
  const shut = d.events.find((e) => e.kind === "Holiday" && e.starts_on <= today && today <= e.ends_on);
  if (shut) return ["", "Events", `Holiday today: ${shut.title}`];
  if (new Date(`${today}T00:00:00Z`).getUTCDay() === 0) return ["", "Events", "No school today"];
  return ["", "Attendance", "Attendance not marked yet today"];
}

/* The first screen answers what a parent opens the app for: is my child at school, what is tomorrow, what is due. */
function Home({ d, me, child, go }) {
  const phone = usePhone();
  const time = useTime();
  const { came, days, percent } = share(d);
  const [tone, icon, line] = todayLine(d, me.today);
  const day = nextDay({ ...d.timetable, today: me.today, time, closed: (date) => d.events.some((e) => e.kind === "Holiday" && e.starts_on <= date && date <= e.ends_on) });
  const due = d.homework.filter((h) => h.due_date >= me.today).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const owed = d.fees.lines.filter((l) => l.open > 0).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const late = owed.filter((l) => l.due_date < me.today).reduce((t, l) => t + l.open, 0);
  const upi = upiLink(d, me.school, child);
  const coming = [...d.datesheet.flatMap((e) => e.papers.map((p) => ({ key: e.name + p.subject, day: p.paper_date, title: `${p.subject} exam`, sub: [e.name, timeOf(p)].filter(Boolean).join(" · ") }))),
    ...d.events.map((e) => ({ key: e.id, day: e.starts_on, title: e.title, sub: [e.kind, timeOf(e)].filter(Boolean).join(" · ") }))].sort((a, b) => a.day.localeCompare(b.day));
  const last = d.results[0];
  return (
    <div className="homecols">
      <div>
        {d.notices.filter((n) => n.urgent && !n.read).map((n) => <button className="card urgent" key={n.id} onClick={() => go("Notices")}><b>Urgent: {n.title}</b><span className="pre">{n.body}</span></button>)}
        <div className="card list"><Go icon={icon} tone={tone} title={line} sub={percent === null ? "No attendance recorded yet" : `${percent}% attendance: ${came} of ${days} days`} onClick={() => go("Attendance")} /></div>
        {phone && <Shortcuts go={go} items={[{ page: "Attendance" }, { page: "Timetable" }, { page: "Results", icon: "Exams" }, { page: "Events" }, { page: "Notices", count: d.notices.filter((n) => !n.read).length }, { page: "Leave", label: "Ask leave" }, { page: "Tests", icon: "Online tests" }, { page: "Store" }]} />}
        {day && <Block title={`Classes ${day.name}`} more="Whole week" onMore={() => go("Timetable")}><DayStrip day={day} text={(c) => ({ top: c.subject, sub: c.teacher || "" })} /></Block>}
        <Block title="Homework to do" onMore={d.homework.length ? () => go("Homework") : undefined}>
          <div className="card list">{due.slice(0, 3).map((h) => <Go key={h.id} title={h.title} sub={h.subject} end={<Due day={h.due_date} today={me.today} />} onClick={() => go("Homework")} />)}
            {!due.length && <p className="mut">Nothing is due.</p>}</div></Block>
      </div>
      <div>
        <Block title="Fees" onMore={() => go("Fees")} more="Details">
          <div className="card"><div className="row between"><div><div className={`num ${late ? "red" : ""}`}>{rs(d.fees.balance)}</div>
            <div className="mut">{!d.fees.charged ? "No fees added yet" : !d.fees.balance ? "All paid" : late ? `${rs(late)} is past its date` : owed[0] ? `${rs(owed[0].open)} due ${nice(owed[0].due_date)}` : "pending"}</div></div>
            {upi && phone && <a className="btn" href={upi}>Pay with UPI</a>}</div></div></Block>
        <Block title="Coming up" onMore={coming.length > 3 ? () => go("Events") : undefined}>
          <div className="card list">{coming.slice(0, 3).map((e) => <Go key={e.key} picture={<DateBox day={e.day} />} title={e.title} sub={e.sub} onClick={() => go("Events")} />)}
            {!coming.length && <p className="mut">No exams or events are coming up.</p>}</div></Block>
        {last && <Block title="Latest result" onMore={() => go("Results")}><div className="card list"><Go icon="Exams" title={last.name} sub={`${last.total} of ${last.max} marks`} end={<b className="num">{last.percent}%</b>} onClick={() => go("Results")} /></div></Block>}
      </div>
    </div>
  );
}
const DateBox = ({ day }) => <span className="datebox"><b>{Number(day.slice(8))}</b>{new Date(day + "T00:00").toLocaleDateString("en-IN", { month: "short" })}</span>;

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
    <div className="card month">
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

function Fees({ d, school, child, today }) {
  const upi = upiLink(d, school, child);
  return (
    <>
      <div className="card pay"><div className="num">{rs(d.fees.balance)}</div><div className="mut">{d.fees.balance ? "still to pay" : "nothing to pay"}</div>
        {upi && <p><a className="btn" href={upi}>Pay with UPI</a><br /><span className="mut">The school confirms your payment with a receipt.</span></p>}</div>
      <div className="card"><h3>Fees</h3>{d.fees.lines.map((l, i) => <div className="row between item money" key={i}><div><b>{l.title}</b><div className="mut">Due {nice(l.due_date)}{l.open > 0 && l.open < l.net && ` · ${rs(l.open)} left`}</div></div><div><b>{rs(l.net)}</b><span className={`tag ${!l.open ? "" : l.due_date < today ? "red" : "amb"}`}>{!l.open ? "Paid" : l.due_date < today ? "Late" : "To pay"}</span></div></div>)}{!d.fees.lines.length && <p className="mut">The school has not added any fees yet.</p>}</div>
      <div className="card"><h3>Receipts</h3>{d.fees.payments.map((p) => <div className="row between item money" key={p.receipt_no}><div><b>Receipt #{p.receipt_no}</b><div className="mut">{nice(p.date)} · {p.mode}</div></div><b>{rs(p.amount)}</b></div>)}{!d.fees.payments.length && <p className="mut">No payments yet.</p>}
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
      {d.results.map((r, i) => <div className="card result" key={r.name + r.date}><div className="row between"><div><h3>{r.name}</h3><div className="mut">{nice(r.date)} · {r.total} of {r.max} marks</div></div><div className="score"><b className="num">{r.percent}%</b><span className="tag plain">Grade {r.grade}</span></div></div>
        {r.subjects.map((s) => <div className="subject" key={s.subject}><div className="row between"><span>{s.subject}</span><b>{s.absent ? "Absent" : `${s.score ?? "–"} / ${s.max_marks}`}</b></div><div className="bar"><i style={{ width: `${s.absent || !s.score ? 0 : Math.min(100, (s.score / s.max_marks) * 100)}%` }} /></div></div>)}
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
    <Compose title="Ask for leave">{(done) => (
      <Form button="Send to school" onSubmit={async ({ file, ...f }) => { const note = await toUpload(file); await api(`/parent/children/${child.id}/leave`, { method: "POST", body: note ? { ...f, file: note } : f }); await reload(); return done("Sent. The school's answer appears here."); }}>
        <Field label="From" name="from_date" type="date" min={today} defaultValue={today} required /><Field label="To" name="to_date" type="date" min={today} defaultValue={today} required />
        <Field label="Reason" name="reason" required />
        <FileField label="Medical note or letter: PDF or photo (optional)" />
      </Form>)}</Compose>
    {!d.leave.length && <p className="mut">You have not asked for any leave.</p>}
    {d.leave.map((l) => <div className="card" key={l.id}><div className="row between"><b>{nice(l.from_date)}{l.to_date !== l.from_date && ` to ${nice(l.to_date)}`}</b><span className={`tag ${l.status === "approved" ? "" : l.status === "rejected" ? "red" : "amb"}`}>{LEAVE[l.status]}</span></div>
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
/* On a phone: the pages under the thumb, and what each other page is called in the bar at the top. */
const MENU = ["Home", "Homework", "Attendance", "Results", "Fees", "Messages", "More"]; // along the top of a computer's screen; the rest are under More
const TABS = [{ page: "Home" }, { page: "Homework" }, { page: "Fees", icon: "money" }, { page: "Messages" }, { page: "More" }];
const ABOUT_PAGE = { Events: "Holidays, functions and exam dates", Timetable: "Classes on each day", Tests: "Tests to take on the screen", Store: "Books, uniform and stationery", Notices: "From the school", Leave: "Ask for days off", Alerts: "Everything the app has told you" };
/* The page that has more about an alert. */
const ABOUT = { absent: "Attendance", event: "Events", exam: "Results", homework: "Homework", leave: "Leave", notice: "Notices", receipt: "Fees", reminder: "Fees", result: "Results" };

/* Homework still to be done, soonest first; what is past its day is folded away. */
function HomeworkList({ d, today }) {
  const card = (h) => <div className="card" key={h.id}><div className="row between"><span className="mut">{h.subject}</span><Due day={h.due_date} today={today} /></div><b>{h.title}</b>{h.details && <div className="pre">{h.details}</div>}<Files list={h.files} parent /></div>;
  const [open, past] = [d.homework.filter((h) => h.due_date >= today).sort((a, b) => a.due_date.localeCompare(b.due_date)), d.homework.filter((h) => h.due_date < today)];
  return (
    <>
      {open.map(card)}
      {!open.length && <div className="card"><p className="mut">No homework is due.</p></div>}
      {past.length > 0 && <details className="past"><summary>Earlier homework ({past.length})</summary>{past.map(card)}</details>}
      {d.syllabus.length > 0 && <div className="card"><h3>What has been taught</h3>{d.syllabus.map((s) => <div className="item" key={s.subject}><div className="row between"><b>{s.subject}</b><span className="mut">{s.done} of {s.total} topics</span></div>
        <div className="bar"><i style={{ width: `${s.total ? (s.done / s.total) * 100 : 0}%` }} /></div>
        <div className="mut">{[s.last && `Last taught: ${s.last}`, s.next && `Next: ${s.next}`].filter(Boolean).join(" · ")}</div></div>)}</div>}
    </>
  );
}

function Child({ child, me, page, go }) {
  const [d, setData] = useState(null);
  const [error, setError] = useState("");
  const reload = useCallback(() => api(`/parent/children/${child.id}`).then(setData).catch((e) => setError(e.message)), [child.id]);
  useEffect(() => { reload(); }, [reload]);
  // The school marked attendance, set homework, took a payment or published a result: it shows here by itself.
  useEffect(() => onLive(() => api(`/parent/children/${child.id}`).then(setData).catch(() => {})), [child.id]);
  useEffect(() => { if (page === "Notices") api("/parent/notices/read", { method: "POST" }).catch(() => {}); }, [page]);
  if (!d) return <Loading error={error} />;
  if (page === "Home") return <><Home d={d} me={me} child={child} go={go} /><InstallHint /></>;
  if (page === "Events") return <ChildEvents d={d} child={child} on={me.assistant} go={go} />;
  if (page === "Fees") return <Fees d={d} school={me.school} child={child} today={me.today} />;
  if (page === "Results") return <Results d={d} school={me.school} child={child} />;
  if (page === "Leave") return <Leave d={d} child={child} today={me.today} reload={reload} />;
  if (page === "Attendance") return <Calendar days={d.attendance} />;
  if (page === "Tests") return <ChildTests child={child} />;
  if (page === "Store") return <ChildStore child={child} onOrdered={reload} />;
  if (page === "Timetable") return <div className="card">{d.timetable.cells.length ? <Week periods={d.timetable.periods} days={DAYS} cell={(day, slot) => { const c = d.timetable.cells.find((x) => x.day === day && x.period === slot); return c && { top: c.subject, sub: c.teacher || "" }; }} /> : <p className="mut">The school has not put up this class's timetable yet.</p>}</div>;
  if (page === "Homework") return <HomeworkList d={d} today={me.today} />;
  return <>{d.notices.map((n) => <div className={`card ${n.urgent ? "urgent" : ""}`} key={n.id}><b>{n.urgent && "Urgent: "}{n.title}</b><div className="pre">{n.body}</div><Files list={n.files} parent /></div>)}{!d.notices.length && <p className="mut">No notices.</p>}</>;
}

/* The pages that are not in the menu, the school's address, and signing out. */
function More({ me, go, setChildId, onSignOut }) {
  const phone = usePhone();
  const pages = PAGES.filter((n) => !(phone ? TABS.map((t) => t.page) : MENU).includes(n));
  return (
    <>
      <div className="card whois"><span className="avatar">{initials(me.name)}</span><div><b>{me.name}</b><small>{me.school.name}</small></div></div>
      {phone && <div className="card list">{me.children.map((c) => <Go key={c.id} picture={<Face s={c} parent />} title={c.name} sub={`Class ${classOf(c)}${c.enrolment_no ? ` · Enrolment no. ${c.enrolment_no}` : ""}`} onClick={() => { setChildId(c.id); go("Home"); }} />)}</div>}
      <div className={phone ? "card list" : "tiles"}>{pages.map((n) => <Go key={n} icon={{ Results: "Exams", Tests: "Online tests", Alerts: "bell" }[n] || n} title={n} sub={phone ? undefined : ABOUT_PAGE[n]} onClick={() => go(n)} />)}</div>
      <h3>School</h3>
      <div className="card"><b>{me.school.name}</b>{me.school.address && <div className="mut">{me.school.address}</div>}{me.school.phone && <p><a className="btn alt" href={`tel:${me.school.phone.replace(/[^+\d]/g, "")}`}>Call the school</a></p>}</div>
      <h3>This app</h3>
      <div className="card list"><DarkRow /><Go icon="out" title="Sign out" onClick={onSignOut} /></div>
      <p className="mut">To change your password, ask the school for a new code.</p>
    </>
  );
}

function Alerts({ me, go, setChildId }) {
  return (
    <div className="card list">
      {me.notifications.map((n) => <Go key={n.id} icon={{ Results: "Exams", Fees: "money" }[ABOUT[n.kind]] || ABOUT[n.kind] || "bell"} tone={n.read_at ? "" : "new"} title={n.title}
        sub={`${me.children.find((c) => c.id === n.student_id)?.name || ""} · ${new Date(n.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`}
        onClick={() => { setChildId(n.student_id); if (ABOUT[n.kind]) go(ABOUT[n.kind]); }} />)}
      {!me.notifications.length && <p className="mut">No alerts yet.</p>}
    </div>
  );
}

/* The same few pages on a computer, on one line with the school's name, alerts and the parent's own page. */
function TopBar({ me, page, go, unread }) {
  const waiting = useUnread();
  return (
    <header>
      <div className="row"><span className="avatar">{initials(me.school.name)}</span><b>{me.school.name}</b></div>
      <nav>{MENU.map((n) => <button key={n} className={n === page || (n === "More" && !MENU.includes(page) && page !== "Alerts") ? "on" : ""} onClick={() => go(n)}>{n}{n === "Messages" && waiting > 0 && <span className="tag">{waiting}</span>}</button>)}</nav>
      <div className="row"><button className="round" aria-label={unread ? `Alerts, ${unread} new` : "Alerts"} onClick={() => go("Alerts")}><span className="tabicon"><Icon name="bell" /><Badge n={unread} /></span></button>
        <button className="round" aria-label={`${me.name}: account and sign out`} onClick={() => go("More")}><span className="avatar">{initials(me.name)}</span></button></div>
    </header>
  );
}

const ParentTabs = ({ current, go }) => { const n = useUnread(); return <Tabs current={current} go={go} items={TABS.map((t) => (t.page === "Messages" ? { ...t, count: n } : t))} />; };

export function Parent() {
  const [me, setMe] = useState(undefined);
  const phone = usePhone();
  const route = useRoute();
  const page = PAGES.includes(route.page) || route.page === "More" ? route.page : "Home";
  const go = route.go;
  // The child looked at last is remembered on this device.
  const [childId, choose] = useState(() => Number(localStorage.getItem("school247-child")) || null);
  const setChildId = (id) => { choose(id); localStorage.setItem("school247-child", id); };
  const [choosing, setChoosing] = useState(false);
  const from = useRef("Home");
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
  const signOut = async () => { await api("/parent/logout", { method: "POST" }); setMe(null); go("Home"); };
  const several = me.children.length > 1;
  const tab = TABS.some((t) => t.page === page);
  if (tab) from.current = page;
  const inside = page === "Messages" && Boolean(route.sub);
  const aboutChild = child && !["Messages", "Alerts", "More"].includes(page);
  const who = child && <><Face s={child} parent /><h1>{child.name}</h1></>;
  return (
    <div className={phone ? "app" : ""}>
      {phone && page === "Home" && <Bar lead={!child ? <div className="phonebar-title"><h1>{me.school.name}</h1></div> : several ? <button className="childpick" aria-label={`${child.name}: choose another child`} onClick={() => setChoosing(true)}>{who}<Icon name="down" /></button> : <div className="childpick">{who}</div>}>
        <button className="round" aria-label={unread ? `Alerts, ${unread} new` : "Alerts"} onClick={() => go("Alerts")}><span className="tabicon"><Icon name="bell" /><Badge n={unread} /></span></button></Bar>}
      {phone && page !== "Home" && <Bar title={page} onBack={!tab || inside ? () => go(inside ? page : from.current) : undefined}>
        {aboutChild && several && <button className={child.photo_id ? "round" : "childpick"} aria-label={`${child.name}: choose another child`} onClick={() => setChoosing(true)}>{child.photo_id ? <Face s={child} parent /> : <>{child.name.split(" ")[0]}<Icon name="down" /></>}</button>}</Bar>}
      {!phone && <TopBar me={me} page={page} go={go} unread={unread} />}
      {!online && <div className="offline" role="status">No connection. This will catch up by itself when the connection is back.</div>}
      <main>
        {!child && <p>No child is linked to your login. Please contact the school.</p>}
        {aboutChild && <div className={phone ? "printonly" : ""}><div className="childhead"><Face s={child} parent /><div><h2>{child.name} · Class {classOf(child)}</h2>{child.enrolment_no && <span className="mut">Enrolment no. {child.enrolment_no}</span>}</div>
          {several && <div className="seg noprint" role="group" aria-label="Child">{me.children.map((c) => <button key={c.id} className={c.id === child.id ? "on" : ""} aria-pressed={c.id === child.id} onClick={() => setChildId(c.id)}>{c.name}</button>)}</div>}</div></div>}
        {page === "Messages" ? <ParentThreads me={me} sub={route.sub} go={go} /> : page === "Alerts" ? <Alerts me={me} go={go} setChildId={setChildId} /> : page === "More" ? <More me={me} go={go} setChildId={setChildId} onSignOut={signOut} />
          : child && <Child key={child.id} child={child} me={me} page={page} go={go} />}
      </main>
      {phone && <ParentTabs current={page} go={go} />}
      <Said />
      {choosing && <Modal title="Choose a child" onClose={() => setChoosing(false)}><div className="list bare">{me.children.map((c) => <Go key={c.id} picture={<Face s={c} parent />} title={c.name} sub={`Class ${classOf(c)}`} end={c.id === child.id && <span className="tag">Shown now</span>} onClick={() => { setChildId(c.id); setChoosing(false); }} />)}</div></Modal>}
    </div>
  );
}
