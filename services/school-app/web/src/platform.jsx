/*
 * School247's own console, for its team only: every school on one page, what is going wrong anywhere,
 * and a record of what the team did. A school never sees these pages.
 */
import { useState } from "react";
import { api, useLoad, useAction, Form, Field, Modal, Loading, nice } from "./lib.jsx";
import { Icon } from "./icons.jsx";

const num = (n) => Number(n).toLocaleString("en-IN");
const many = (n, one, more = one + "s") => `${num(n)} ${n === 1 ? one : more}`;
const secs = (ms) => (ms === null || ms === undefined ? "—" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const when = (t) => (t ? new Date(t).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
function ago(t) {
  if (!t) return "Never";
  const mins = Math.max(0, Math.round((Date.now() - new Date(t).getTime()) / 60000));
  if (mins < 2) return "Just now";
  if (mins < 60) return `${mins} minutes ago`;
  if (mins < 60 * 36) return `${Math.round(mins / 60)} hours ago`;
  return `${Math.round(mins / 1440)} days ago`;
}
/* How many things are wrong at a school, in words. */
const trouble = (s) => [s.failedMessages && many(s.failedMessages, "message") + " failed", s.failedRuns && many(s.failedRuns, "automation") + " stopped", s.errors && many(s.errors, "crash", "crashes")].filter(Boolean);

const KINDS = { absent: "Absent notice", reminder: "Fee reminder", due_soon: "Fee due soon", receipt: "Receipt", notice: "Notice", nudge: "Nudge to staff", summary: "Weekly summary", enquiry: "Enquiry reply", test: "Test message" };
const RULES = { absent: "Tell parents a child is absent", fee_reminder: "Remind parents of late fees", fee_due_soon: "Fee due soon", attendance_nudge: "Chase attendance", marks_nudge: "Chase exam marks", enquiry_followup: "Follow up enquiries", weekly_summary: "Weekly summary" };
const DID = { "support.opened": "Opened in support view", "support.owner_password": "Gave the owner a temporary password", "support.paused": "Paused the school", "support.resumed": "Resumed the school", "support.allowance": "Changed the message allowance" };

function Check({ ok, warn, title, children }) {
  return <div className="row check"><span className={`tag ${ok ? "" : warn ? "amb" : "red"}`}>{ok ? "Working" : warn ? "Check" : "Not set"}</span><span><b>{title}</b><span className="mut"> {children}</span></span></div>;
}

export function Schools({ go, onChange }) {
  const { data: d, error, reload } = useLoad("/platform/schools", { gap: 30 });
  const [open, setOpen] = useState(null);
  const [find, setFind] = useState("");
  if (!d) return <Loading error={error} />;
  const t = d.totals;
  const sys = d.system;
  const card = (icon, title, value, sub) => <div className="card stat"><div><div className="mut">{title}</div><div className="num">{value}</div><div className="mut">{sub}</div></div><Icon name={icon} /></div>;
  const shown = d.schools.filter((s) => `${s.name} ${s.owner} ${s.ownerEmail}`.toLowerCase().includes(find.trim().toLowerCase()));
  const chosen = d.schools.find((s) => s.id === open);
  return (
    <>
      <h2>Schools ({t.schools})</h2>
      <div className="grid">
        {card("Schools", "Schools", `${t.active} of ${t.schools}`, `used in the last 7 days${t.paused ? ` · ${t.paused} paused` : ""}`)}
        {card("Students", "People", num(t.students), `students · ${num(t.staff)} staff logins · ${num(t.parents)} parents signed up`)}
        {card("Messages", "WhatsApp this month", num(d.used), d.shared ? "sent from School247's number" : "the shared number is not set up")}
        {card("Activity", "Speed, last 7 days", secs(t.speed), t.requests ? `average of ${many(t.requests, "request")} · ${num(t.slow)} slow · ${many(t.errors, "crash", "crashes")}` : "nothing measured yet")}
      </div>

      <div className="card health"><h3>Is everything switched on?</h3>
        <Check ok={sys.database < 800} warn title="Database">answered in {secs(sys.database)} just now.</Check>
        <Check ok={sys.timer.on && sys.timer.ran && Date.now() - new Date(sys.timer.ran.at).getTime() < 36 * 3600000} warn={sys.timer.on} title="Morning timer">
          {!sys.timer.on ? "CRON_SECRET is not set, so automations only run when someone opens the app."
            : sys.timer.ran ? `last ran ${ago(sys.timer.ran.at).toLowerCase()} (${when(sys.timer.ran.at)}): ${many(sys.timer.ran.schools, "school")}, ${many(sys.timer.ran.sent || 0, "message")} sent.`
              : "is set, but it has not run since this version went live. It runs at about 9:00 and 11:30 every morning."}</Check>
        <Check ok={d.shared} title="Shared WhatsApp number">{d.shared ? "is connected. Schools without their own number send through it." : "is not connected, so every school's messages wait for a tap."}</Check>
        <Check ok={sys.keys} title="Channel keys">{sys.keys ? "can be saved safely." : "CHANNEL_SECRET is not set, so schools cannot connect their own WhatsApp, SMS or email."}</Check>
        <Check ok={sys.ask} title="Ask box">{sys.ask ? "has an AI key." : "has no AI key, so Ask is hidden."}</Check>
        <Check ok={sys.signup !== "open"} warn title="New schools">{sys.signup === "code" ? "can register only with the sign-up code." : sys.signup === "closed" ? "cannot register: no sign-up code is set." : "can register without a code."}</Check>
      </div>

      <div className="card">
        <div className="row between"><h3>Every school</h3>{d.schools.length > 6 && <input aria-label="Find a school" placeholder="Find a school or owner" value={find} onChange={(e) => setFind(e.target.value)} style={{ maxWidth: 240 }} />}</div>
        <p className="mut">Each school may send {num(d.standard)} WhatsApp messages a month unless you set a different allowance for it. The count starts again on {nice(d.resets)}.</p>
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>School</th><th>Students</th><th>Last used</th><th>Messages</th><th>Speed</th><th>Problems</th><th></th></tr>
          {shown.map((s) => { const bad = trouble(s); const over = s.used >= s.allowance; return (
            <tr key={s.id}>
              <td><b>{s.name}</b>{s.paused && <span className="tag red">Paused</span>}<div className="mut">{s.owner || "No owner login"}{s.ownerEmail && ` · ${s.ownerEmail}`}</div></td>
              <td data-label="Students">{num(s.students)}</td>
              <td data-label="Last used"><span className={s.active ? "" : "mut"}>{ago(s.lastUsed)}</span></td>
              <td data-label="Messages"><span className={`tag ${over ? "red" : s.used >= s.allowance * 0.8 ? "amb" : ""}`}>{num(s.used)} of {num(s.allowance)}</span></td>
              <td data-label="Speed">{secs(s.speed)}{s.slow > 0 && <span className="mut"> · {num(s.slow)} slow</span>}</td>
              <td data-label="Problems">{bad.length ? <span className="tag red">{bad.join(", ")}</span> : <span className="mut">None</span>}</td>
              <td><button className="btn sm alt" onClick={() => setOpen(s.id)}>Open</button></td>
            </tr>); })}
        </tbody></table></div>
        {!shown.length && <p className="mut">No school matches.</p>}
      </div>
      {chosen && <School s={chosen} d={d} onClose={() => setOpen(null)} reload={reload} enter={async () => { await api(`/platform/schools/${chosen.id}/support`, { method: "POST" }); await onChange(); go("Home"); }} />}
    </>
  );
}

/* One school: the facts, then the four things the team can do for it. */
function School({ s, d, onClose, reload, enter }) {
  const look = useAction();
  const pass = useAction();
  const resume = useAction();
  const [given, setGiven] = useState(null);
  const fact = (label, value) => <div><span className="mut">{label}</span><b>{value}</b></div>;
  return (
    <Modal title={s.name} onClose={onClose}>
      {s.paused && <div className="card note amb"><p><b>This school is paused.</b> Nobody there can sign in, and nothing is sent for it. Reason given: {s.pausedReason}</p></div>}
      <div className="facts">
        {fact("Owner", s.owner ? `${s.owner} · ${s.ownerEmail}` : "No owner login")}
        {fact("People", `${many(s.students, "student")}, ${many(s.staff, "staff login")}, ${many(s.parents, "parent")} signed up`)}
        {fact("Last used", `${ago(s.lastUsed)}${s.lastUsed ? ` (${when(s.lastUsed)})` : ""}`)}
        {fact("Today", s.markedToday ? `Attendance marked for ${many(s.markedToday, "student")}` : "No attendance marked yet")}
        {fact("Automations", `${s.automations} of 7 switched on${s.failedRuns ? ` · ${many(s.failedRuns, "run")} stopped this week` : ""}`)}
        {fact("Messages", `${num(s.used)} of ${num(s.allowance)} sent this month · ${num(s.waiting)} waiting for a tap${s.failedMessages ? ` · ${num(s.failedMessages)} failed this week` : ""}`)}
        {fact("Speed, last 7 days", s.requests ? `${secs(s.speed)} average over ${many(s.requests, "request")} · ${num(s.slow)} slow · ${many(s.errors, "crash", "crashes")}` : "Nothing measured yet")}
      </div>

      <h3>Help this school</h3>
      <div className="card action-card"><div><b>Look inside</b><p className="mut">See the school exactly as its owner sees it, to find what they are stuck on. You can look but not change anything, and the school can see in its Activity that you looked.</p></div>
        <div>{look.notice}<button className="btn" disabled={look.busy} onClick={() => look.run(enter)}>Open support view</button></div></div>

      <div className="card action-card"><div><b>Owner cannot sign in</b><p className="mut">Gives {s.owner || "the owner"} a temporary password and signs them out everywhere. They must choose their own password the moment they sign in.</p>
        {given && <p className="given">Temporary password for {given.email}: <code>{given.password}</code><br /><span className="mut">Read it to them on the phone. It is shown only this once.</span></p>}</div>
        <div>{pass.notice}<button className="btn alt" disabled={pass.busy || !s.owner} onClick={() => { if (confirm(`Give ${s.owner} a temporary password? Their current password will stop working.`)) pass.run(async () => { setGiven(await api(`/platform/schools/${s.id}/owner-password`, { method: "POST" })); }); }}>Give a temporary password</button></div></div>

      <div className="card action-card"><div><b>WhatsApp allowance</b><p className="mut">Messages this school may send from School247's number each month. Leave it empty for the standard {num(d.standard)}.</p>
        <div className="inline-form"><Form button="Save" reset={false} onSubmit={async (f) => { await api(`/platform/schools/${s.id}`, { method: "PUT", body: { allowance: f.allowance === "" ? null : Number(f.allowance) } }); await reload(); return "Saved."; }}>
          <input aria-label={`Allowance for ${s.name}`} name="allowance" type="number" min="0" max="1000000" inputMode="numeric" defaultValue={s.custom ? s.allowance : ""} placeholder={`${d.standard} (standard)`} /></Form></div></div></div>

      {s.paused
        ? <div className="card action-card"><div><b>Resume this school</b><p className="mut">Everyone can sign in again, and its automations and messages carry on. Nothing was deleted while it was paused.</p></div>
          <div>{resume.notice}<button className="btn" disabled={resume.busy} onClick={() => resume.run(async () => { await api(`/platform/schools/${s.id}/resume`, { method: "POST" }); await reload(); })}>Resume</button></div></div>
        : <div className="card action-card"><div><b>Pause this school</b><p className="mut">Staff and parents cannot sign in, the enquiry form closes, and nothing is sent. All records are kept, and you can resume at any time.</p>
          <Form button="Pause this school" onSubmit={async (f) => { if (!confirm(`Pause ${s.name}? Nobody there will be able to sign in until you resume it.`)) return ""; await api(`/platform/schools/${s.id}/pause`, { method: "POST", body: f }); await reload(); return ""; }}>
            <Field label="Reason (the school sees this in its Activity)" name="reason" maxLength="200" required /></Form></div></div>}
    </Modal>
  );
}

export function Problems() {
  const { data: d, error } = useLoad("/platform/problems", { gap: 30 });
  if (!d) return <Loading error={error} />;
  const clean = !d.messages.length && !d.runs.length && !d.requests.length;
  return (
    <>
      <h2>Problems</h2>
      {clean && <div className="card note"><p><b>Nothing has gone wrong in the last 7 days.</b> No message failed, no automation stopped, and no request was slow or crashed.</p></div>}

      <div className="card"><h3>Messages that failed ({d.messages.reduce((n, m) => n + m.n, 0)})</h3>
        {d.messages.length ? <div className="wrap"><table className="cards"><tbody>
          <tr><th>School</th><th>Kind</th><th>How many</th><th>Why</th><th>Last</th></tr>
          {d.messages.map((m, i) => <tr key={i}><td><b>{m.school}</b></td><td data-label="Kind">{KINDS[m.kind] || m.kind}</td><td data-label="How many">{num(m.n)}</td><td data-label="Why" className="detail">{m.error || "No reason given"}</td><td data-label="Last">{when(m.last)}</td></tr>)}
        </tbody></table></div> : <p className="mut">None in the last 7 days.</p>}</div>

      <div className="card"><h3>Automations that stopped ({d.runs.length})</h3>
        {d.runs.length ? <div className="wrap"><table className="cards"><tbody>
          <tr><th>School</th><th>Automation</th><th>When</th></tr>
          {d.runs.map((r) => <tr key={r.id}><td><b>{r.school}</b></td><td data-label="Automation">{RULES[r.key] || r.key}</td><td data-label="When">{when(r.ran_at)}</td></tr>)}
        </tbody></table></div> : <p className="mut">None in the last 7 days. A stopped automation is tried again on the next run.</p>}</div>

      <div className="card"><h3>Slowest and crashing pages</h3>
        <p className="mut">A request is kept here when it takes longer than {secs(d.slowAfter)} or crashes. Numbers and names in the address are replaced with ":id", so nobody can be identified from it.</p>
        {d.pages.length ? <div className="wrap"><table className="cards"><tbody>
          <tr><th>Address</th><th>Times</th><th>Average</th><th>Worst</th><th>Crashes</th></tr>
          {d.pages.map((p, i) => <tr key={i}><td><code>{p.method} {p.path}</code></td><td data-label="Times">{num(p.n)}</td><td data-label="Average">{secs(p.average)}</td><td data-label="Worst">{secs(p.worst)}</td><td data-label="Crashes">{p.errors ? <span className="tag red">{num(p.errors)}</span> : "0"}</td></tr>)}
        </tbody></table></div> : <p className="mut">None in the last 7 days.</p>}</div>

      {d.requests.length > 0 && <div className="card"><h3>Latest, newest first</h3>
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>When</th><th>School</th><th>Address</th><th>Took</th><th>Result</th></tr>
          {d.requests.map((r) => <tr key={r.id}><td>{when(r.at)}</td><td data-label="School">{r.school || <span className="mut">Not signed in</span>}</td><td data-label="Address"><code>{r.method} {r.path}</code></td><td data-label="Took">{secs(r.ms)}</td>
            <td data-label="Result">{r.status >= 500 ? <><span className="tag red">Crashed</span> <span className="detail">{r.note}</span></> : <span className="tag amb">Slow</span>}</td></tr>)}
        </tbody></table></div></div>}
    </>
  );
}

export function TeamLog() {
  const { data, error } = useLoad("/platform/events", { gap: 30 });
  if (!data) return <Loading error={error} />;
  return (
    <>
      <h2>Team log</h2>
      <div className="card">
        {data.length ? <div className="wrap"><table className="cards"><tbody>
          <tr><th>When</th><th>Who</th><th>School</th><th>What</th><th>Details</th></tr>
          {data.map((e) => <tr key={e.id}><td>{when(e.created_at)}</td><td data-label="Who">{e.who}</td><td data-label="School"><b>{e.school}</b></td><td data-label="What">{DID[e.action] || e.action}</td><td data-label="Details" className="detail">{e.detail}</td></tr>)}
        </tbody></table></div> : <p className="mut">Nothing yet. Every time someone from School247 opens a school, resets a password, pauses a school or changes an allowance, it is written here.</p>}
      </div>
    </>
  );
}
