/* Messages between parents and the school. One conversation is about one child.
   The same conversation box is used on both sides: the school's page and the parent app. */
import { useState } from "react";
import { api, useLoad, useAction, Form, Field, Modal, Loading, classOf } from "./lib.jsx";

const when = (iso) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/* The messages in order, and a box to answer. mine says which side this person is on. */
function Conversation({ path, parent, onChange }) {
  const { data: d, error, reload } = useLoad(path);
  const { run, busy, notice } = useAction();
  const [text, setText] = useState("");
  if (!d) return <Loading error={error} />;
  const send = () => run(async () => { await api(`${path}/messages`, { method: "POST", body: { body: text } }); setText(""); await reload(); await onChange?.(); });
  return (
    <>
      <div className="talk">
        {d.messages.map((m) => (
          <div className={`msg ${m.from_parent === Boolean(parent) ? "me" : ""}`} key={m.id}>{m.body}
            <small>{m.from_parent ? (parent ? "You" : d.parent) : m.by} · {when(m.at)}{m.from_parent === Boolean(parent) && m.seen ? " · Seen" : ""}</small></div>))}
      </div>
      {notice}
      {d.closed ? <p className="mut">{parent ? "The school has closed this conversation. Start a new one if you need to." : "This conversation is closed."}</p> : (
        <div className="reply">
          <textarea aria-label="Your reply" rows="2" maxLength="1000" placeholder="Write your reply" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn" disabled={busy || !text.trim()} onClick={send}>Send</button>
        </div>)}
      {!parent && <button className="btn sm alt" disabled={busy} onClick={() => run(async () => { await api(`${path}/close`, { method: "POST", body: { closed: !d.closed } }); await reload(); await onChange?.(); })}>{d.closed ? "Open this conversation again" : "Close this conversation"}</button>}
    </>
  );
}

/* The school's side: every conversation this person may answer, those waiting first. */
export function ParentMessages({ me }) {
  const { data, error, reload } = useLoad("/threads");
  const students = useLoad(me.user.role === "teacher" ? "/students" : "/students?view=names");
  const [open, setOpen] = useState(null);
  const [writing, setWriting] = useState(false);
  if (!data) return <Loading error={error} />;
  const waiting = data.filter((t) => t.waiting).length;
  return (
    <>
      <div className="row between"><h2>Parent messages{waiting > 0 && <span className="count">{waiting} waiting</span>}</h2>
        <button className="btn" onClick={() => setWriting(true)}>Write to a parent</button></div>
      <div className="card">
        {data.map((t) => (
          <div className="row between item person" key={t.id}>
            <div className="about"><b>{t.subject}</b>{t.waiting && <span className="tag amb">Waiting for a reply</span>}{t.closed && <span className="tag plain">Closed</span>}{t.unread > 0 && <span className="tag">{t.unread} new</span>}
              <div className="mut">{t.student} · Class {classOf(t)} · {t.parent} · {when(t.last_at)}</div>
              <div className="mut clip">{t.last_from_parent ? "Parent: " : "School: "}{t.last}</div></div>
            <button className="btn sm alt" onClick={() => setOpen(t)}>Open</button>
          </div>))}
        {!data.length && <p className="mut">No messages yet. Parents write from the Messages tab of the parent app, and their message appears here.</p>}
      </div>
      {open && <Modal title={`${open.subject} · ${open.student}, Class ${classOf(open)}`} onClose={() => { setOpen(null); reload(); }}><Conversation path={`/threads/${open.id}`} onChange={reload} /></Modal>}
      {writing && <Modal title="Write to a parent" onClose={() => setWriting(false)}>
        <p className="mut">The message goes to the parent app. It works only for a parent who has signed in to the parent app at least once.</p>
        <Form button="Send" onSubmit={async (f) => { await api("/threads", { method: "POST", body: { ...f, student_id: Number(f.student_id) } }); await reload(); setWriting(false); }}>
          <div className="form"><Field label="About which student" name="student_id" options={(students.data || []).filter((s) => s.active !== false).map((s) => [s.id, `${s.name} (${classOf(s)})`])} /><Field label="Subject" name="subject" required maxLength="100" /></div>
          <label>Message<textarea name="body" rows="4" required maxLength="1000" /></label>
        </Form></Modal>}
    </>
  );
}

/* The parent's side, inside the parent app. */
/* A small count beside the Messages tab: replies from the school not yet read. */
export function UnreadReplies() {
  const { data } = useLoad("/parent/threads");
  const n = (data || []).reduce((t, x) => t + x.unread, 0);
  return n > 0 ? ` (${n})` : null;
}

export function ParentThreads({ me }) {
  const threads = useLoad("/parent/threads");
  const [open, setOpen] = useState(null);
  if (!threads.data) return <Loading error={threads.error} />;
  if (open) {
    return (
      <div className="card"><div className="row between"><h3>{open.subject} · {open.student}</h3><button className="btn sm alt" onClick={() => { setOpen(null); threads.reload(); }}>Back</button></div>
        <Conversation path={`/parent/threads/${open.id}`} parent onChange={threads.reload} /></div>
    );
  }
  return (
    <>
      <div className="card"><h3>Write to the school</h3>
        <p className="mut">Your message goes to your child's class teacher and the school office. They reply here.</p>
        <Form button="Send" onSubmit={async (f) => { await api("/parent/threads", { method: "POST", body: { ...f, student_id: Number(f.student_id) } }); await threads.reload(); return "Sent. You will see the reply here."; }}>
          <div className="form">{me.children.length > 1 ? <Field label="About" name="student_id" options={me.children.map((c) => [c.id, c.name])} /> : <input type="hidden" name="student_id" value={me.children[0]?.id || ""} />}
            <Field label="Subject" name="subject" required maxLength="100" placeholder="Homework, leave, fees…" /></div>
          <label>Message<textarea name="body" rows="3" required maxLength="1000" /></label>
        </Form></div>
      <div className="card"><h3>Your conversations</h3>
        {threads.data.map((t) => (
          <div className="row between item person" key={t.id}>
            <div className="about"><b>{t.subject}</b>{t.unread > 0 && <span className="tag">{t.unread} new</span>}{t.closed && <span className="tag plain">Closed</span>}
              <div className="mut">{t.student} · {when(t.last_at)}</div><div className="mut clip">{t.last}</div></div>
            <button className="btn sm alt" onClick={() => setOpen(t)}>Open</button>
          </div>))}
        {!threads.data.length && <p className="mut">You have not written to the school yet.</p>}
      </div>
    </>
  );
}
