/* The two things on the office home screen: ask for something, and see what is waiting today. */
import { useState } from "react";
import { api, useAction, Loading, rs, nice, classOf } from "./lib.jsx";
import { Approval } from "./fees.jsx";
import { Icon } from "./shell.jsx";

const EXAMPLES = ["Who has not paid in class 5?", "How much money came today?", "Write a notice: school is closed on Friday"];

/* A change the assistant prepared. It happens only when Yes is pressed, through the normal route. */
function Proposal({ p, onDone }) {
  const { run, busy, notice } = useAction();
  const [state, setState] = useState("");
  return (
    <div className="proposal">
      <p>{p.summary}</p>
      {notice}
      {state ? <p className={state === "Done." ? "ok" : "mut"}>{state}</p> : (
        <div className="row">
          <button className="btn" disabled={busy} onClick={() => run(async () => { await api(p.path, { method: "POST", body: p.body }); setState("Done."); await onDone(); })}>Yes, do it</button>
          <button className="btn alt" disabled={busy} onClick={() => setState("Not done.")}>No</button>
        </div>
      )}
    </div>
  );
}

export function Ask({ me, onDone }) {
  const [question, setQuestion] = useState("");
  const [talk, setTalk] = useState([]);
  const { run, busy, notice } = useAction();
  const send = (q) => run(async () => {
    const history = talk.map(({ question: was, answer }) => ({ question: was, answer }));
    const r = await api("/ask", { method: "POST", body: { question: q, history } });
    setTalk((t) => [...t, { id: t.length, question: q, ...r }]);
    setQuestion("");
  });
  return (
    <div className="card ask">
      <form className="cmd" onSubmit={(e) => { e.preventDefault(); if (question.trim()) send(question.trim()); }}>
        <span className="spark" aria-hidden="true"><Icon name="spark" /></span>
        <textarea rows="1" maxLength="1000" aria-label="Ask School247" disabled={!me.ask} placeholder="Ask about your school, or tell School247 what to do" value={question} onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form.requestSubmit(); } }} />
        <button className="btn" disabled={busy || !me.ask || !question.trim()}>Ask</button>
      </form>
      {!me.ask && <p className="mut note">Ask is not set up yet. It needs an OpenRouter or Anthropic key added to the server.</p>}
      {me.ask && !talk.length && <div className="row chips"><span className="try">Try</span>{EXAMPLES.map((x) => <button type="button" className="btn sm alt" key={x} disabled={busy} onClick={() => send(x)}>{x}</button>)}</div>}
      {notice}
      {[...talk].reverse().map((t) => (
        <div className="said" key={t.id}>
          <p><b>{t.question}</b></p>
          <p>{t.answer}</p>
          {t.proposals.map((p, i) => <Proposal key={i} p={p} onDone={onDone} />)}
        </div>
      ))}
    </div>
  );
}

export const Todo = ({ icon, tone = "", text, sub, children }) => (
  <div className="todo"><span className={`chip ${tone}`}><Icon name={icon} /></span>
    <span className="todo-text">{text}{sub && <small>{sub}</small>}</span><span className="row">{children}</span></div>
);
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export const marksText = (e) => (e.missing
  ? `${e.name}, Class ${classOf(e)}: ${plural(e.missing, "mark")} still to enter (${e.gaps.map((g) => `${g.subject} ${g.n}${g.teachers.length ? `, ${g.teachers.join(" and ")}` : ""}`).join("; ")}).`
  : `${e.name}, Class ${classOf(e)}: all marks are in. Ready to publish.`);
/* Staff phone numbers are not kept, so WhatsApp opens with the message and the sender picks the teacher. */
const nudge = (e, teacher) => `https://wa.me/?text=${encodeURIComponent(`${teacher}, please enter the marks for ${e.name}, Class ${classOf(e)}. Still missing: ${e.gaps.filter((g) => g.teachers.includes(teacher)).map((g) => g.subject).join(", ")}.`)}`;

export function Today({ list, me, go }) {
  const { data: t, error, reload } = list;
  const [send, setSend] = useState(null);
  const { run, busy, notice } = useAction();
  if (!t) return <Loading error={error} />;
  const decide = (id, status) => run(async () => { await api(`/leave/${id}/decide`, { method: "POST", body: { status } }); await reload(); });
  const waiting = (t.trouble.messages > 0) + (t.trouble.runs > 0) + Boolean(t.trouble.allowance) + (t.overdue.count > 0) + (t.absent.tell.length > 0) + (t.unmarked.length > 0) + t.leave.length + (t.calls.length > 0) + t.exams.length + (t.threads > 0);
  const odd = t.unusual || [];
  const nothing = t.students && !odd.length && !t.trouble.messages && !t.trouble.runs && !t.trouble.allowance && !t.overdue.remind.length && !t.absent.tell.length && !t.unmarked.length && !t.leave.length && !t.calls.length && !t.exams.length && !t.threads;
  return (
    <div className="card">
      <div className="row between"><h3>Needs your attention{waiting > 0 && <span className="count">{waiting}</span>}</h3>
        <span className="eyebrow">Drafted for you. Nothing is sent until you approve.</span></div>
      {notice}
      {t.trouble.messages > 0 && <Todo icon="Messages" tone="red" text={`${plural(t.trouble.messages, "message")} could not be sent.`} sub="Open Messages to see why and try again.">
        <button className="btn" onClick={() => go("Messages")}>Open messages</button></Todo>}
      {t.trouble.allowance && <Todo icon="Messages" tone="red" text="This month's WhatsApp allowance is used up." sub={`New messages wait in Messages for a tap until ${nice(t.trouble.allowance)}. Ask School247 if you need more.`}>
        <button className="btn" onClick={() => go("Messages")}>Open messages</button></Todo>}
      {t.trouble.runs > 0 && <Todo icon="bolt" tone="red" text="An automation stopped with an error today." sub="It will be tried again by itself. The history shows which one.">
        <button className="btn alt" onClick={() => go("Automations")}>Open automations</button></Todo>}
      {odd.map((u, i) => <Todo key={`odd${i}`} icon="Activity" tone="amb" text={u.text} sub="Out of the ordinary. Worth a look.">
        <button className="btn alt" onClick={() => go(u.page, u.sub)}>Look</button></Todo>)}
      {!t.students && <Todo icon="Students" text="There are no students yet."><button className="btn" onClick={() => go("Students", "add")}>Add students</button></Todo>}
      {t.overdue.count > 0 && <Todo icon="Pending fees" tone="red" sub={t.overdue.remind.length ? "Reminder messages are written. Nothing is sent until you approve." : ""} text={`${plural(t.overdue.count, "student")} ${t.overdue.count === 1 ? "is" : "are"} late with fees: ${rs(t.overdue.amount)}.`}>
        {t.overdue.remind.length > 0 && <button className="btn" onClick={() => setSend({ kind: "reminder", ids: t.overdue.remind, title: "Fee reminders" })}>Remind {plural(t.overdue.remind.length, "parent")}</button>}
        <button className="btn alt" onClick={() => go("Pending fees")}>See who</button></Todo>}
      {t.absent.tell.length > 0 && <Todo icon="Messages" tone="amb" sub="Messages are written. Nothing is sent until you approve." text={`${plural(t.absent.tell.length, "absent child", "absent children")}: parents not told yet.`}>
        <button className="btn" onClick={() => setSend({ kind: "absent", ids: t.absent.tell, title: "Tell parents of absent students" })}>Tell parents</button></Todo>}
      {t.unmarked.length > 0 && <Todo icon="Attendance" tone="amb" text={`Attendance is not marked for ${plural(t.unmarked.length, "class", "classes")}: ${t.unmarked.slice(0, 6).join(", ")}${t.unmarked.length > 6 ? "…" : ""}.`}>
        <button className="btn alt" onClick={() => go("Attendance")}>Mark it</button></Todo>}
      {t.leave.map((l) => <Todo key={l.id} icon="Leave" text={`Leave for ${l.name} (${classOf(l)}), ${nice(l.from_date)}${l.to_date !== l.from_date ? ` to ${nice(l.to_date)}` : ""}: ${l.reason}`}>
        <button className="btn" disabled={busy} onClick={() => decide(l.id, "approved")}>Approve</button>
        <button className="btn alt" disabled={busy} onClick={() => decide(l.id, "rejected")}>Refuse</button></Todo>)}
      {t.threads > 0 && <Todo icon="Parent messages" tone="amb" text={`${plural(t.threads, "parent")} ${t.threads === 1 ? "is" : "are"} waiting for a reply.`} sub="They wrote from the parent app.">
        <button className="btn" onClick={() => go("Parent messages")}>Open messages</button></Todo>}
      {t.calls.length > 0 && <Todo icon="Admissions" text={`Call back about admission: ${t.calls.slice(0, 4).map((c) => `${c.parent} (${c.child})`).join(", ")}${t.calls.length > 4 ? "…" : ""}.`}>
        <button className="btn alt" onClick={() => go("Admissions")}>Open</button></Todo>}
      {t.exams.map((e) => <Todo key={e.id} icon="Exams" tone={e.missing ? "amb" : "ok"} text={marksText(e)}>
        {e.teachers.map((name) => <a className="btn" key={name} target="_blank" rel="noreferrer" href={nudge(e, name)}>Remind {name}</a>)}
        <button className={e.missing ? "btn alt" : "btn"} onClick={() => go("Exams", String(e.id))}>{e.missing ? "Open" : "Check and publish"}</button></Todo>)}
      {Boolean(nothing) && <div className="clear"><span className="chip ok"><Icon name="check" /></span><span><b>All clear.</b> Nothing is waiting for you.</span></div>}
      {me.whatsapp === "link" && me.can.message && <p className="mut">Approved messages wait in <button className="btn sm alt" onClick={() => go("Messages")}>Messages</button> for you to send on WhatsApp.</p>}
      {send && <Approval {...send} onClose={() => { setSend(null); reload(); }} />}
    </div>
  );
}
