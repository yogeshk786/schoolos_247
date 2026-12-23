/* The two things on the office home screen: ask for something, and see what is waiting today. */
import { useState } from "react";
import { api, useAction, Loading, rs, nice, classOf } from "./lib.jsx";
import { Approval } from "./fees.jsx";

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
      <h3>Ask</h3>
      {!me.ask ? <p className="mut">Ask is not set up yet. It needs an AI key added to the server.</p> : (
        <>
          <form onSubmit={(e) => { e.preventDefault(); if (question.trim()) send(question.trim()); }}>
            <label>Say what you want, in any language
              <textarea rows="2" maxLength="1000" value={question} onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form.requestSubmit(); } }} /></label>
            <div className="row">
              <button className="btn" disabled={busy || !question.trim()}>Ask</button>
              {!talk.length && EXAMPLES.map((x) => <button type="button" className="btn sm alt" key={x} disabled={busy} onClick={() => send(x)}>{x}</button>)}
            </div>
          </form>
          {notice}
          {[...talk].reverse().map((t) => (
            <div className="said" key={t.id}>
              <p><b>{t.question}</b></p>
              <p>{t.answer}</p>
              {t.proposals.map((p, i) => <Proposal key={i} p={p} onDone={onDone} />)}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

const Todo = ({ text, children }) => <div className="row todo"><span>{text}</span><span className="row">{children}</span></div>;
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
  const nothing = t.students && !t.overdue.remind.length && !t.absent.tell.length && !t.unmarked.length && !t.leave.length && !t.calls.length && !t.exams.length;
  return (
    <div className="card">
      <h3>Today</h3>
      {notice}
      {!t.students && <Todo text="There are no students yet."><button className="btn" onClick={() => go("Students", "add")}>Add students</button></Todo>}
      {t.overdue.count > 0 && <Todo text={`${plural(t.overdue.count, "student")} ${t.overdue.count === 1 ? "is" : "are"} late with fees: ${rs(t.overdue.amount)}.`}>
        {t.overdue.remind.length > 0 && <button className="btn" onClick={() => setSend({ kind: "reminder", ids: t.overdue.remind, title: "Fee reminders" })}>Remind {plural(t.overdue.remind.length, "parent")}</button>}
        <button className="btn alt" onClick={() => go("Pending fees")}>See who</button></Todo>}
      {t.absent.tell.length > 0 && <Todo text={`${plural(t.absent.tell.length, "absent child", "absent children")}: parents not told yet.`}>
        <button className="btn" onClick={() => setSend({ kind: "absent", ids: t.absent.tell, title: "Tell parents of absent students" })}>Tell parents</button></Todo>}
      {t.unmarked.length > 0 && <Todo text={`Attendance is not marked for ${plural(t.unmarked.length, "class", "classes")}: ${t.unmarked.slice(0, 6).join(", ")}${t.unmarked.length > 6 ? "…" : ""}.`}>
        <button className="btn alt" onClick={() => go("Attendance")}>Mark it</button></Todo>}
      {t.leave.map((l) => <Todo key={l.id} text={`Leave for ${l.name} (${classOf(l)}), ${nice(l.from_date)}${l.to_date !== l.from_date ? ` to ${nice(l.to_date)}` : ""}: ${l.reason}`}>
        <button className="btn" disabled={busy} onClick={() => decide(l.id, "approved")}>Approve</button>
        <button className="btn alt" disabled={busy} onClick={() => decide(l.id, "rejected")}>Refuse</button></Todo>)}
      {t.calls.length > 0 && <Todo text={`Call back about admission: ${t.calls.slice(0, 4).map((c) => `${c.parent} (${c.child})`).join(", ")}${t.calls.length > 4 ? "…" : ""}.`}>
        <button className="btn alt" onClick={() => go("Admissions")}>Open</button></Todo>}
      {t.exams.map((e) => <Todo key={e.id} text={marksText(e)}>
        {e.teachers.map((name) => <a className="btn" key={name} target="_blank" rel="noreferrer" href={nudge(e, name)}>Remind {name}</a>)}
        <button className={e.missing ? "btn alt" : "btn"} onClick={() => go("Exams", String(e.id))}>{e.missing ? "Open" : "Check and publish"}</button></Todo>)}
      {Boolean(nothing) && <p>Nothing is waiting. All done.</p>}
      {me.whatsapp === "link" && me.can.message && <p className="mut">Approved messages wait in <button className="btn sm alt" onClick={() => go("Messages")}>Messages</button> for you to send on WhatsApp.</p>}
      {send && <Approval {...send} onClose={() => { setSend(null); reload(); }} />}
    </div>
  );
}
