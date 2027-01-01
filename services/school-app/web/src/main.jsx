import { ClassPick } from "./pick.jsx";
import { Seating } from "./seating.jsx";
import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { api, useLoad, useRoute, Form, Field, Loading, Logo, Splash, rs, nice, startLive, stopLive, onLive } from "./lib.jsx";
import { Dashboard, Dues, FeeStructure } from "./fees.jsx";
import { Students, MyClasses, Messages, Activity } from "./school.jsx";
import { Staff } from "./staff.jsx";
import { Timetable } from "./timetable.jsx";
import { Syllabus } from "./syllabus.jsx";
import { MyLeave, Payroll } from "./staffwork.jsx";
import { Expenses } from "./expenses.jsx";
import { Analytics } from "./analytics.jsx";
import { ParentMessages } from "./threads.jsx";
import { OnlineTests } from "./quizzes.jsx";
import { Store } from "./store.jsx";
import { Settings } from "./settings.jsx";
import { Admissions, Attendance, Leave, Notices, Reports } from "./daily.jsx";
import { Events, Assistant } from "./events.jsx";
import { Homework, Exams } from "./academics.jsx";
import { Parent } from "./parent.jsx";
import { Home } from "./home.jsx";
import { Automations } from "./automations.jsx";
import { Channels } from "./channels.jsx";
import { Schools, Problems, TeamLog } from "./platform.jsx";
import { CollectFee } from "./collect.jsx";
import { ErpUpload } from "./erp.jsx";
import { Shell, More, HELP, useTheme } from "./shell.jsx";
import { PasswordForm } from "./password.jsx";

/* Lets a phone put the app on its home screen with its own icon. Parents and staff get their own, each opening on its own sign-in. */
{
  const parent = /^\/parent\b/.test(location.pathname);
  const add = (rel, href) => document.head.appendChild(Object.assign(document.createElement("link"), { rel, href: import.meta.env.BASE_URL + href }));
  add("manifest", parent ? "parent.webmanifest" : "staff.webmanifest");
  add("apple-touch-icon", "icon-192.png");
  document.head.appendChild(Object.assign(document.createElement("meta"), { name: "theme-color", content: "#ffffff" }));
}

const PAGES = { Home, Automations, "Collect fee": CollectFee, "ERP upload": ErpUpload, Dashboard, Analytics, Students, Staff, "My leave": MyLeave, Admissions, Attendance, Leave, Homework, Timetable, Syllabus, Exams, Seating, "Online tests": OnlineTests, "Fee structure": FeeStructure, "Pending fees": Dues, Store, Expenses, Payroll, Reports, Notices, Events, Assistant, "Parent messages": ParentMessages, Messages, Channels, Activity, Settings, Schools, Problems, "Team log": TeamLog };
const TEACHER_PAGES = { Home, Attendance, Leave, Homework, Timetable, Syllabus, Exams, Seating, "Online tests": OnlineTests, Events, "Parent messages": ParentMessages, "My classes": MyClasses, "My leave": MyLeave, More };
/* Pages that need a permission. The server checks it too; this only hides what would be refused. */
const NEEDS = { "ERP upload": ["import"], Schools: ["platform"], Problems: ["platform"], "Team log": ["platform"], Channels: ["setup"], Automations: ["message"], Messages: ["message"], Assistant: ["message"], Activity: ["audit"], Settings: ["setup", "structure"], Staff: ["setup", "team"], "My leave": ["employee"], Expenses: ["expenses"], Payroll: ["setup"], Analytics: ["audit"], "Online tests": ["tests"], Store: ["store"] };

function SignIn({ onDone, team }) {
  const [creating, setCreating] = useState(false);
  /* school247.in/team: the same sign-in, without the parts meant for schools and parents. */
  if (team) return (
    <div className="auth">
    <div className="hero"><Logo /><h1>School247 team console.</h1>
      <ul><li>Every school on one page</li><li>What is going wrong, and where</li><li>Help a school without changing its records</li></ul></div>
    <div className="narrow"><h2>School247 team</h2><div className="card">
      <h3>Sign in</h3>
      <Form reset={false} button="Sign in" onSubmit={async (f) => { await api("/login", { method: "POST", body: f }); await onDone(); }}>
        <Field label="Email" name="email" type="email" autoComplete="username" required />
        <Field label="Password" name="password" type="password" minLength="8" autoComplete="current-password" required />
      </Form>
    </div>
    <p className="mut">Only emails that School247 has listed as its team see the console. Anyone else lands in their own school.</p>
    <p><a className="link" href="/portal">School sign-in</a></p></div>
    </div>
  );
  return (
    <div className="auth">
    <div className="hero"><Logo /><h1>Run your school from one place.</h1>
      <ul><li>Admissions, attendance and leave</li><li>Fees, receipts and reminders</li><li>Homework, exams and parent access</li></ul></div>
    <div className="narrow signin"><div className="row"><span className="phoneonly"><Logo /></span><h2>School247</h2></div><div className="card">
      <h3>{creating ? "Register your school" : "Sign in"}</h3>
      <Form key={String(creating)} reset={false} button={creating ? "Create account" : "Sign in"} onSubmit={async (f) => { await api(creating ? "/signup" : "/login", { method: "POST", body: f }); await onDone(); }}>
        {creating && <><Field label="School name" name="school" required /><Field label="Your name" name="name" required /></>}
        <Field label="Email" name="email" type="email" autoComplete="username" required />
        <Field label="Password" name="password" type="password" minLength="8" autoComplete={creating ? "new-password" : "current-password"} required />
        {creating && <Field label="Sign-up code (if you were given one)" name="code" />}
      </Form>
    </div>
    <button className="btn alt" onClick={() => setCreating(!creating)}>{creating ? "I already have an account" : "Register a new school"}</button>
    <p><a className="link" href="/parent">Are you a parent? Sign in here</a></p></div>
    </div>
  );
}

function App({ team }) {
  const [me, setMe] = useState(undefined);
  const { page, sub, go } = useRoute();
  const load = useCallback(() => api("/me").then(setMe).catch(() => setMe(null)), []);
  useEffect(() => { load(); }, [load]);
  // Signed in: start listening for changes. Who the person is and what the school has set is looked at again too, at most once a minute.
  const signedIn = Boolean(me);
  useEffect(() => { if (signedIn) startLive("/live"); else stopLive(); }, [signedIn]);
  useEffect(() => onLive(load, 60), [load]);
  // The team address opens on the console.
  const console_ = Boolean(team && me?.can.platform);
  useEffect(() => { if (console_ && !location.hash) go("Schools"); }, [console_, go]);
  if (me === undefined) return <Splash />;
  if (me === null) return <SignIn onDone={load} team={team} />;
  const signOut = async () => { await api("/logout", { method: "POST" }); go("Home"); setMe(null); };
  if (me.user.must_change) return (
    <div className="narrow"><h2>Choose your own password</h2>
      <div className="card"><p>Hello {me.user.name}. You were given a temporary password. Choose your own now; nobody else will know it.</p><PasswordForm given onDone={load} /></div>
      <button className="btn alt" onClick={signOut}>Sign out</button></div>
  );
  const pages = me.user.role === "teacher" ? TEACHER_PAGES : PAGES;
  const names = Object.keys(pages).filter((n) => !NEEDS[n] || NEEDS[n].some((p) => me.can[p]));
  const current = names.includes(page) ? page : names[0];
  const Page = pages[current];
  const leave = async () => { await api("/platform/support/exit", { method: "POST" }); await load(); go("Schools"); };
  return <Shell me={me} names={names} current={current} sub={page === current ? sub : ""} go={go} onSignOut={signOut} onLeave={leave}><div className="page" style={HELP[current] ? { "--help": JSON.stringify(HELP[current]) } : undefined}><Page key={current} me={me} sub={sub} go={go} onChange={load} names={names} onSignOut={signOut} /></div></Shell>;
}

/* Public: the admission enquiry form. */
function Enquiry({ slug }) {
  const { data, error } = useLoad(`/public/enquiry/${slug}`);
  const [sent, setSent] = useState(false);
  const [applying, setApplying] = useState(false);
  if (!data) return <div className="narrow"><Loading error={error} /></div>;
  return (
    <div className="narrow"><h2>{data.school}</h2><div className="card">
      {sent ? <p className="ok">{applying ? "Thank you. Your application has reached the school. Please bring the birth certificate and the last report card when you visit." : "Thank you. The school will contact you soon."}</p> : (
        <><h3>{applying ? "Apply for admission" : "Admission enquiry"}</h3>
          <div className="row tabs"><button type="button" className={`btn sm ${applying ? "alt" : ""}`} aria-pressed={!applying} onClick={() => setApplying(false)}>I only want to ask</button><button type="button" className={`btn sm ${applying ? "" : "alt"}`} aria-pressed={applying} onClick={() => setApplying(true)}>I want to apply</button></div>
          <Form button={applying ? "Send application" : "Send enquiry"} onSubmit={async (f) => { await api(`/public/enquiry/${slug}`, { method: "POST", body: { ...f, apply: applying } }); setSent(true); }}>
            <Field label="Child's name" name="child" required /><ClassPick label="Class sought" known={data.classes || []} required /><Field label="Your name" name="parent" required />
            <Field label="Your WhatsApp number" name="phone" inputMode="tel" required />
            {applying && <><Field label="Child's date of birth" name="dob" type="date" required max={new Date().toLocaleDateString("en-CA")} /><Field label="School the child goes to now (if any)" name="previous_school" maxLength="120" />
              <Field label="Home address" name="address" required maxLength="300" /><Field label="Your email (optional)" name="email" type="email" maxLength="120" /></>}
            <Field label="Anything you want to ask" name="note" />
            <input className="hide" name="website" tabIndex="-1" autoComplete="off" aria-hidden="true" />
          </Form></>)}
    </div><p className="mut">Your details are shared only with this school, to reply to your enquiry.</p></div>
  );
}

/* Public: what a parent sees from the link in a message. */
function Statement({ token }) {
  const { data: d, error, reload } = useLoad(`/public/statement/${token}`);
  // A parent who comes back to this page sees the latest: a payment the office has just recorded is already there.
  useEffect(() => { const back = () => { if (!document.hidden) reload(); }; document.addEventListener("visibilitychange", back); return () => document.removeEventListener("visibilitychange", back); }, [reload]);
  if (!d) return <div className="narrow"><Loading error={error} /></div>;
  const upi = d.school.upi_id && d.balance > 0 && `upi://pay?pa=${encodeURIComponent(d.school.upi_id)}&pn=${encodeURIComponent(d.school.name)}&am=${d.balance}&cu=INR&tn=${encodeURIComponent("Fees " + d.student.name)}`;
  return (
    <div className="narrow"><h2>{d.school.name}</h2><div className="mut">{d.school.address} {d.school.phone}</div>
      <div className="card"><h3>{d.student.name} · Class {d.student.cls}</h3><div className="num">{rs(d.balance)}</div><div className="mut">pending</div>
        {upi && <p className="noprint"><a className="btn" href={upi}>Pay with UPI</a><br /><span className="mut">Or pay to {d.school.upi_id}. The school confirms your payment with a receipt.</span></p>}</div>
      <div className="card"><h3>Fees</h3><table><tbody>{d.lines.map((l, i) => <tr key={i}><td>{l.title}</td><td>{rs(l.net)}</td><td>{l.open ? `${rs(l.open)} due ${nice(l.due_date)}` : "Paid"}</td></tr>)}</tbody></table>{!d.lines.length && <p className="mut">The school has not added any fees yet.</p>}</div>
      {d.notices.length > 0 && <div className="card"><h3>Notices</h3>{d.notices.map((n) => <div key={n.id}><b>{n.title}</b><div className="pre">{n.body}</div></div>)}</div>}
      <div className="card"><h3>Receipts</h3><table><tbody>{d.payments.map((p) => <tr key={p.receipt_no}><td>#{p.receipt_no}</td><td>{nice(p.date)}</td><td>{p.mode}</td><td>{rs(p.amount)}</td></tr>)}</tbody></table>{!d.payments.length && <p className="mut">No payments yet.</p>}</div>
      <p className="noprint"><button className="btn alt" onClick={() => window.print()}>Print or save as PDF</button></p>
    </div>
  );
}

const [, kind, key] = location.pathname.split("/");
const Themed = ({ children }) => { useTheme(); return children; };
createRoot(document.getElementById("root")).render(
  <StrictMode><Themed>{kind === "enquiry" && key ? <Enquiry slug={key} /> : kind === "s" && key ? <Statement token={key} /> : kind === "parent" ? <Parent /> : <App team={kind === "team"} />}</Themed></StrictMode>,
);
