/* The frame around the staff app: sidebar, top bar, quick jump (Ctrl+K) and light or dark colours. */
import { useEffect, useState } from "react";
import { Logo, Modal, useOnline } from "./lib.jsx";
import { PasswordForm } from "./password.jsx";

const ICONS = {
  Home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  "Collect fee": "M3 7h18v10H3zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  Dashboard: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  Students: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5c2 .8 3 2.8 3 5.5",
  Staff: "M5 6h14v14H5zM12 13a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM8.4 17.5c.5-1.7 1.9-2.6 3.6-2.6s3.1.9 3.6 2.6M10 6V3.5h4V6",
  Admissions: "M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM4 20c0-3.5 2.7-6 6-6 1.5 0 2.8.5 3.8 1.3M18 14v6M15 17h6",
  Attendance: "M5 5h14v15H5zM5 9h14M8 3v4M16 3v4M9 14l2 2 4-4",
  Leave: "M5 5h14v15H5zM5 9h14M8 3v4M16 3v4M10 13l4 4M14 13l-4 4",
  Homework: "M6 4h12v16H6zM9 8h6M9 12h6M9 16h3",
  Seating: "M4 5h16M5 9h4v3H5zM10 9h4v3h-4zM15 9h4v3h-4zM5 15h4v3H5zM10 15h4v3h-4zM15 15h4v3h-4z",
  "Online tests": "M5 4h14v16H5zM8.5 9l1.5 1.5L12.5 8M8.5 15l1.5 1.5 2.5-2.5M15 9.5h1.5M15 15.5h1.5",
  "Parent messages": "M4 5h12v8H9l-3 3v-3H4zM18 9h2v8h-2v3l-3-3h-5",
  Analytics: "M4 19h16M6 15l4-5 3 3 5-7M18 6h-3M18 6v3",
  Store: "M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2",
  Expenses: "M5 4h14v17l-3-2-2 2-2-2-2 2-2-2-3 2zM9 9h6M9 13h6",
  Payroll: "M3 7h18v11H3zM3 11h18M7 15h4",
  "My leave": "M5 5h14v15H5zM5 9h14M8 3v4M16 3v4M9 14h6",
  Timetable: "M4 5h16v15H4zM4 10h16M4 15h16M9.5 5v15M15 5v15",
  Syllabus: "M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h10M9 8h5",
  Exams: "M12 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM9 13l-1 8 4-2 4 2-1-8",
  "Fee structure": "M7 5h10M7 9h10M15 5c0 6-4 7-8 7l7 8",
  "Pending fees": "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  Reports: "M4 20h16M7 17v-6M12 17V6M17 17v-9",
  Notices: "M4 10v4h3l8 5V5l-8 5zM18 9a4 4 0 0 1 0 6",
  Messages: "M4 5h16v11H9l-5 4z",
  Events: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h3v3H8z",
  Assistant: "M4 5h16v11H9l-5 4zM12 7.5l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z",
  Activity: "M3 12h4l3 7 4-14 3 7h4",
  Settings: "M4 7h10M18 7h2M4 17h2M10 17h10M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  Schools: "M3 21h18M5 21V8l7-4 7 4v13M9 21v-5h6v5M9 11h.01M15 11h.01",
  Problems: "M12 4l9 16H3zM12 10v4M12 17h.01",
  "Team log": "M6 4h12v16H6zM9 8h6M9 12h6M9 16h4",
  "My classes": "M4 6l8-3 8 3-8 3zM7 8v6c3 2 7 2 10 0V8",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4 4",
  spark: "M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9zM18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z",
  check: "M5 12.5l4.5 4.5L19 7.5",
  ring: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z",
  flame: "M12 3c.6 3 3 4.6 4.4 6.8A6.2 6.2 0 0 1 12 21a6.2 6.2 0 0 1-4.6-10.4c.4 1.3 1.1 2 2.1 2.4-.4-3.4.6-7 2.5-10z",
  bolt: "M13 3L5 14h6l-1 7 8-11h-6z",
  Automations: "M13 3L5 14h6l-1 7 8-11h-6z",
  Channels: "M7 7a5 5 0 0 0 0 10h3M17 7a5 5 0 0 1 0 10h-3M8 12h8",
  arrow: "M5 12h14M13 6l6 6-6 6",
  menu: "M4 7h16M4 12h16M4 17h16",
  moon: "M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10z",
  money: "M3 7h18v10H3zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
};
export const Icon = ({ name }) => <svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name] || ICONS.Dashboard} /></svg>;

const GROUPS = [["School247", ["Schools", "Problems", "Team log"]], ["Start", ["Home", "Automations", "Collect fee", "Dashboard", "Analytics"]], ["People", ["Students", "Staff", "Admissions", "My classes", "My leave"]], ["Academics", ["Attendance", "Leave", "Homework", "Timetable", "Syllabus", "Exams", "Seating", "Online tests"]],
  ["Finance", ["Fee structure", "Pending fees", "Store", "Expenses", "Payroll", "Reports"]], ["Communication", ["Notices", "Events", "Assistant", "Parent messages", "Messages", "Channels"]], ["System", ["Activity", "Settings"]]];

/* One plain line on each page saying what to do there. */
export const HELP = {
  Channels: "Connect your school's own WhatsApp Business, SMS and email, so messages go out by themselves.",
  Automations: "Switch on the work you want done by itself. Anything left off waits for your approval on Home.",
  "Collect fee": "Find the student, type the amount the parent gave, choose how they paid, then save.",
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
  Assistant: "Answers parents' questions about exam dates and school events, and nothing else.",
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

export const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

/* Colour choice is kept in the browser; without one, the device's setting is used. */
const startTheme = () => { try { const t = localStorage.getItem("theme"); if (t) return t; } catch { /* storage blocked */ } return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"; };
export function useTheme() {
  const [theme, setTheme] = useState(startTheme);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  return () => { const next = theme === "dark" ? "light" : "dark"; setTheme(next); try { localStorage.setItem("theme", next); } catch { /* storage blocked */ } };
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

export function Shell({ me, names, current, go, onSignOut, onLeave, children }) {
  const [menu, setMenu] = useState(false);
  const [jump, setJump] = useState(false);
  const [account, setAccount] = useState(false);
  const toggleTheme = useTheme();
  const online = useOnline();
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
    <div className="shell">
      <aside className={`side ${menu ? "open" : ""}`}>
        <div className="brand"><Logo />School247</div>
        {GROUPS.map(([title, pages]) => {
          const shown = pages.filter((n) => names.includes(n));
          return shown.length > 0 && <div key={title}><div className="group">{title}</div>
            {shown.map((n) => <button key={n} data-page={n} className={n === current ? "on" : ""} aria-current={n === current ? "page" : undefined} onClick={() => open(n)}><Icon name={n} />{n}</button>)}</div>;
        })}
      </aside>
      {menu && <button className="shade" aria-label="Close menu" onClick={() => setMenu(false)} />}
      <div style={{ minWidth: 0 }}>
        {me.support && <div className="support-bar" role="status"><span><b>Support view.</b> You are looking at {me.school.name} as its owner sees it. You can look, but nothing can be changed here.</span>
          <button className="btn sm" onClick={onLeave}>Leave support view</button></div>}
        <div className="top">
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
        </div>
        {!online && <div className="offline" role="status">No connection. What you see is the last saved view; it will catch up by itself when the connection is back.</div>}
        <main>{children}</main>
      </div>
      {account && <Modal title="Change my password" onClose={() => setAccount(false)}>
        <p className="mut">{me.user.name} · {me.user.email}</p><PasswordForm /></Modal>}
      {jump && <Jump names={names} go={open} onClose={() => setJump(false)} />}
    </div>
  );
}
