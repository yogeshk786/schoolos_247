/* The frame around the staff app: sidebar, top bar, quick jump (Ctrl+K) and light or dark colours. */
import { Fragment, useEffect, useRef, useState } from "react";
import { Logo, Modal, useLoad, useOnline, usePhone } from "./lib.jsx";
import { Icon, initials } from "./icons.jsx";
import { Bar, Tabs, Go, Said, Toggle } from "./phone.jsx";
import { PasswordForm } from "./password.jsx";

const GROUPS = [["School247", ["Schools", "Problems", "Team log"]], ["Start", ["Home", "Automations", "Collect fee", "ERP upload", "Dashboard", "Analytics"]], ["People", ["Students", "Staff", "Admissions", "My classes", "My leave"]], ["Academics", ["Attendance", "Leave", "Homework", "Timetable", "Syllabus", "Exams", "Seating", "Online tests"]],
  ["Finance", ["Fee structure", "Pending fees", "Store", "Expenses", "Payroll", "Reports"]], ["Communication", ["Notices", "Events", "Assistant", "Parent messages", "Messages", "Channels"]], ["System", ["Activity", "Settings"]]];

/* One plain line on each page saying what to do there. */
export const HELP = {
  Channels: "Connect your school's own WhatsApp Business, SMS and email, so messages go out by themselves.",
  Automations: "Switch on the work you want done by itself. Anything left off waits for your approval on Home.",
  "Collect fee": "Find the student, type the amount the parent gave, choose how they paid, then save.",
  "ERP upload": "Bring in fees, attendance and marks from the Excel file of your ERP, as often as you like.",
  Students: "Press Open to see a student's exam results, fees and parents. Use the buttons at the top to add students.",
  Admissions: "Parents who asked about admission. Note each call so nobody is forgotten.",
  Attendance: "Everyone starts as Present. Tap Absent for children who did not come, then press Save attendance.",
  Leave: "Requests from parents. Press Approve or Refuse.",
  Homework: "Choose the class, write the homework and press Publish. Parents see it on their phone.",
  Exams: "Press Marks to type marks. Parents see them only after the principal publishes.",
  "My classes": "The students in your classes.",
  "Fee structure": "Write what each class has to pay. Bills are made from this.",
  "Pending fees": "Students who still have to pay. You can send reminders from here.",
  Reports: "Money billed and received.",
  Notices: "Write an announcement. Parents see it in the parent app.",
  Messages: "Messages ready to send on WhatsApp.",
  Events: "The school calendar: events, holidays and meetings. Parents see it in the parent app.",
  Assistant: "Answers parents' questions about exam dates, holidays and school events, and nothing else.",
  Activity: "Who changed what, and when.",
  Settings: "Choose a topic. Each topic saves by itself.",
  Seating: "Who sits where in each exam room. Classmates are kept apart, and the seat is printed on the hall ticket.",
  "Online tests": "Multiple-choice tests that students take from the parent app. They are marked by themselves.",
  "Parent messages": "What parents have written from the parent app, and your replies. One conversation is about one child.",
  Analytics: "The school's figures over time: money, attendance, admissions and exam results.",
  Store: "Books, uniform, clubs and courses that parents order from the parent app. Each order is added to the child's fees.",
  Expenses: "Write down what the school spends. Each kind is set against its budget and last month.",
  Payroll: "The month's salaries, worked out from staff attendance. Save each one, then mark it as paid.",
  "My leave": "Ask for leave, and see your own attendance and salary slips.",
  Timetable: "Which subject and teacher each class has in each period of the week.",
  Syllabus: "The topics of each subject in order, the plan for each, and what has been taught so far.",
  Staff: "Everyone who works at your school: their logins, daily attendance and leave.",
  Schools: "Every school on School247: who uses it, how fast it is and what is going wrong. Press Open to help one. Only the School247 team sees this.",
  Problems: "Everything that went wrong at any school in the last 7 days. Only the School247 team sees this.",
  "Team log": "What the School247 team did, to which school, and when.",
};

/* Colour choice is kept in the browser; without one, the device's setting is used. */
const startTheme = () => { try { const t = localStorage.getItem("theme"); if (t) return t; } catch { /* storage blocked */ } return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"; };
export function useTheme() {
  const [theme, setTheme] = useState(startTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#151a22" : "#ffffff"); // the strip above the app on a phone
  }, [theme]);
  const toggle = () => { const next = theme === "dark" ? "light" : "dark"; setTheme(next); try { localStorage.setItem("theme", next); } catch { /* storage blocked */ } };
  return { dark: theme === "dark", toggle };
}
export const DarkRow = () => { const { dark, toggle } = useTheme(); return <Toggle icon="moon" title="Dark colours" on={dark} onChange={toggle} />; };

/* ---------- the teacher's app on a phone ---------- */
const INSIDE = ["Exams", "Parent messages", "Seating"]; // pages whose address can name one thing that is open
const TABS = [{ page: "Home" }, { page: "Attendance" }, { page: "Homework" }, { page: "Parent messages", label: "Messages" }, { page: "More" }];
function TeacherTabs({ current, go }) {
  const waiting = useLoad("/threads/waiting").data?.count || 0;
  return <Tabs current={current} go={go} items={TABS.map((t) => (t.page === "Parent messages" ? { ...t, count: waiting } : t))} />;
}
/* Every page that is not a tab, then the teacher's own things. */
export function More({ me, names, go, onSignOut }) {
  const [password, setPassword] = useState(false);
  const rest = names.filter((n) => !TABS.some((t) => t.page === n));
  return (
    <>
      <div className="card whois"><span className="avatar">{initials(me.user.name)}</span><div><b>{me.user.name}</b><small>{me.user.email}</small></div></div>
      {GROUPS.map(([title, pages]) => { const shown = pages.filter((n) => rest.includes(n)); return shown.length > 0 && <Fragment key={title}><h3>{title}</h3>
        <div className="card list">{shown.map((n) => <Go key={n} icon={n} title={n} onClick={() => go(n)} />)}</div></Fragment>; })}
      <h3>My login</h3>
      <div className="card list"><DarkRow /><Go icon="lock" title="Change my password" onClick={() => setPassword(true)} /><Go icon="out" title="Sign out" onClick={onSignOut} /></div>
      {password && <Modal title="Change my password" onClose={() => setPassword(false)}><PasswordForm /></Modal>}
    </>
  );
}

function Jump({ names, go, onClose }) {
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const found = names.filter((n) => n.toLowerCase().includes(text.trim().toLowerCase()));
  const pick = (n) => { go(n); onClose(); };
  return (
    <div className="modal palette" role="dialog" aria-label="Jump to a page" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div>
        <input autoFocus placeholder="Jump to a page…" aria-label="Page name" value={text} onChange={(e) => { setText(e.target.value); setAt(0); }} onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          if (e.key === "Enter" && found[at]) pick(found[at]);
          if (e.key === "ArrowDown") { e.preventDefault(); setAt(Math.min(at + 1, found.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setAt(Math.max(at - 1, 0)); }
        }} />
        {found.map((n, i) => <button key={n} className={i === at ? "on" : ""} onClick={() => pick(n)}><Icon name={n} />{n}</button>)}
      </div>
    </div>
  );
}

export function Shell({ me, names, current, sub, go, onSignOut, onLeave, children }) {
  const [menu, setMenu] = useState(false);
  const [jump, setJump] = useState(false);
  const [account, setAccount] = useState(false);
  const { toggle: toggleTheme } = useTheme();
  const online = useOnline();
  // A teacher on a phone gets tabs at the bottom instead of the menu. Back leads to the tab they came from.
  const app = usePhone() && me.user.role === "teacher";
  const tab = TABS.some((t) => t.page === current);
  const last = useRef("Home");
  if (tab) last.current = current;
  const inside = Boolean(sub) && INSIDE.includes(current);
  useEffect(() => {
    const key = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setJump(true); }
      if (e.key === "Escape") setMenu(false);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  const open = (name) => { go(name); setMenu(false); scrollTo(0, 0); };
  return (
    <div className={app ? "app" : "shell"}>
      {!app && <aside className={`side ${menu ? "open" : ""}`}>
        <div className="brand"><Logo />School247</div>
        {GROUPS.map(([title, pages]) => {
          const shown = pages.filter((n) => names.includes(n));
          return shown.length > 0 && <div key={title}><div className="group">{title}</div>
            {shown.map((n) => <button key={n} data-page={n} className={n === current ? "on" : ""} aria-current={n === current ? "page" : undefined} onClick={() => open(n)}><Icon name={n} />{n}</button>)}</div>;
        })}
      </aside>}
      {menu && <button className="shade" aria-label="Close menu" onClick={() => setMenu(false)} />}
      <div style={{ minWidth: 0 }}>
        {me.support && <div className="support-bar" role="status"><span><b>Support view.</b> You are looking at {me.school.name} as its owner sees it. You can look, but nothing can be changed here.</span>
          <button className="btn sm" onClick={onLeave}>Leave support view</button></div>}
        {app ? (current === "Home"
          ? <Bar lead={<><Logo /><div className="phonebar-title"><h1>{me.school.name}</h1><small>{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</small></div></>}>
            <button className="round" aria-label={`${me.user.name}: my login and other pages`} onClick={() => go("More")}><span className="avatar">{initials(me.user.name)}</span></button></Bar>
          : <Bar title={TABS.find((t) => t.page === current)?.label || current} onBack={!tab || inside ? () => go(inside ? current : last.current) : undefined} />)
        : <div className="top">
          <button className="icon-btn burger" aria-label="Open menu" onClick={() => setMenu(true)}><Icon name="menu" /></button>
          <span className="school">{me.school.name}<span className="crumb"> / {current}</span></span>
          <span className={`livemark ${online ? "" : "off"}`} title={online ? "This screen updates by itself. There is no need to reload." : "No connection. This screen will catch up by itself."}><i /><span>{online ? "Live" : "Offline"}</span></span>
          <button className="icon-btn search" onClick={() => setJump(true)}><Icon name="search" /><span className="wide">Jump to…</span><kbd className="wide">Ctrl K</kbd></button>
          <button className="icon-btn" aria-label="Switch light or dark" onClick={toggleTheme}><Icon name="moon" /></button>
          <button className="me-btn" aria-label={`${me.user.name}: change my password`} title="Change my password" onClick={() => !me.support && setAccount(true)}>
            <span className="avatar">{initials(me.user.name)}</span>
            <span className="who">{me.user.name}<small>{me.support ? "support view" : me.user.role}</small></span>
          </button>
          <button className="btn sm alt" onClick={onSignOut}>Sign out</button>
        </div>}
        {!online && <div className="offline" role="status">No connection. What you see is the last saved view; it will catch up by itself when the connection is back.</div>}
        <main>{children}</main>
      </div>
      {account && <Modal title="Change my password" onClose={() => setAccount(false)}>
        <p className="mut">{me.user.name} · {me.user.email}</p><PasswordForm /></Modal>}
      {app && <TeacherTabs current={current} go={go} />}
      <Said />
      {jump && <Jump names={names.filter((n) => n !== "More")} go={open} onClose={() => setJump(false)} />}
    </div>
  );
}
