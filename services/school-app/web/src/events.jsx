/* The school calendar, and the assistant that answers questions about exam dates, events and notices. */
import { Fragment, useEffect, useRef, useState } from "react";
import { api, useLoad, useAction, Form, Field, Modal, Loading, nice, dayOf, timeOf, classOf } from "./lib.jsx";
import { ClassesField, Pick, useLists } from "./pick.jsx";

const KINDS = ["Event", "Holiday", "Parent meeting", "Sports", "Trip"];
const daysOf = (e) => (e.ends_on === e.starts_on ? dayOf(e.starts_on) : `${dayOf(e.starts_on)} to ${dayOf(e.ends_on)}`);
const month = (day) => new Date(day + "T00:00").toLocaleDateString("en-IN", { month: "short" });

/* One line of the calendar: the date as a small block, then what is on. */
const Entry = ({ day, title, tag, sub, note, children }) => (
  <div className="entry"><span className="datebox"><b>{Number(day.slice(8))}</b>{month(day)}</span>
    <div className="about"><b>{title}</b><span className={`tag ${tag === "Exam" ? "amb" : "plain"}`}>{tag}</span><div className="mut">{sub}</div>{note && <div className="pre">{note}</div>}</div>
    {children && <div className="row">{children}</div>}</div>
);

const EventFields = ({ e = {}, today }) => (
  <>
    <Field label="Name of the event" name="title" maxLength="120" defaultValue={e.title} required />
    <div className="form">
      <label>Kind<select name="kind" defaultValue={e.kind || KINDS[0]}>{KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
      <Field label="Date" name="starts_on" type="date" min={e.starts_on && e.starts_on < today ? e.starts_on : today} defaultValue={e.starts_on} required />
      <Field label="Last day, if longer than a day" name="ends_on" type="date" min={today} defaultValue={e.ends_on === e.starts_on ? "" : e.ends_on} />
      <Field label="Starts at (optional)" name="start_time" type="time" defaultValue={e.start_time} />
      <Field label="Ends at (optional)" name="end_time" type="time" defaultValue={e.end_time} />
      <Field label="Place (optional)" name="place" maxLength="120" defaultValue={e.place} />
    </div>
    <ClassesField label="Who is it for" name="audience" every="Everyone in the school" start={e.audience} />
    <label>Details for parents (optional)<textarea name="details" rows="2" maxLength="600" defaultValue={e.details} placeholder="What to wear or bring, who may come" /></label>
  </>
);

export function Events({ me, go }) {
  const [past, setPast] = useState(false);
  const { data, error, reload } = useLoad(past ? "/events?past=1" : "/events");
  const [edit, setEdit] = useState(null);
  const [cancel, setCancel] = useState(null);
  const { run, busy, notice } = useAction();
  if (!data) return <Loading error={error} />;
  const may = me.can.message;
  return (
    <>
      <h2>Events</h2>
      {may && <div className="card"><h3>Add an event</h3>
        <Form button="Add to calendar" onSubmit={async (f) => { await api("/events", { method: "POST", body: f }); await reload(); return "Added. Parents see it in the parent app."; }}><EventFields today={me.today} /></Form></div>}
      <div className="card"><div className="row between"><h3>{past ? "Past events" : "Coming up"}</h3><button className="btn sm alt" onClick={() => setPast(!past)}>{past ? "Show coming up" : "Show past events"}</button></div>
        {notice}
        {data.map((e) => <Entry key={e.id} day={e.starts_on} title={e.title} tag={e.kind} note={e.details}
          sub={[daysOf(e), timeOf(e), e.place, e.audience ? `Class ${e.audience}` : "Everyone"].filter(Boolean).join(" · ")}>
          {may && !past && <><button className="btn sm alt" onClick={() => setEdit(e)}>Change</button><button className="btn sm alt" onClick={() => setCancel(e)}>Cancel event</button></>}</Entry>)}
        {!data.length && <p className="mut">{past ? "No past events." : "Nothing on the calendar yet."}</p>}
        {!past && me.user.role !== "teacher" && <p className="mut">Exam dates are not added here. They come from the date sheets in <button className="linkish" onClick={() => go("Exams")}>Exams</button>.</p>}
      </div>
      {edit && <Modal title="Change event" onClose={() => setEdit(null)}>
        <Form button="Save" reset={false} onSubmit={async (f) => { await api(`/events/${edit.id}`, { method: "PUT", body: f }); setEdit(null); await reload(); }}><EventFields e={edit} today={me.today} /></Form>
        <p className="mut">Parents get an alert if the date, time, place or classes change.</p></Modal>}
      {cancel && <Modal title="Cancel this event?" onClose={() => setCancel(null)}>
        <p><b>{cancel.title}</b>, {daysOf(cancel)}. It leaves the calendar, and its parents get an alert that it is cancelled.</p>
        <div className="row"><button className="btn" disabled={busy} onClick={() => run(async () => { const id = cancel.id; setCancel(null); await api(`/events/${id}/cancel`, { method: "POST" }); await reload(); })}>Yes, cancel it</button>
          <button className="btn alt" onClick={() => setCancel(null)}>Keep it</button></div></Modal>}
    </>
  );
}

/* The chat, used by parents and by the school when trying it out. What was just asked shows at once, and the answer follows below it. */
function AskDates({ path, extra, examples, note, hello, onAsked }) {
  const [question, setQuestion] = useState("");
  const [talk, setTalk] = useState([]);
  const [waiting, setWaiting] = useState("");
  const { run, busy, notice } = useAction();
  const end = useRef(null);
  useEffect(() => { const box = end.current; if (box) box.scrollTop = box.scrollHeight; }, [talk, waiting]);
  const send = (q) => run(async () => {
    setWaiting(q);
    setQuestion("");
    try {
      const r = await api(path, { method: "POST", body: { ...extra, question: q, history: talk.slice(-6).map(({ question: was, answer }) => ({ question: was, answer })) } });
      setTalk((t) => [...t, { id: t.length, question: q, answer: r.answer }]);
      onAsked?.();
    } catch (err) { setQuestion(q); throw err; } finally { setWaiting(""); }
  });
  return (
    <div className="card chat">
      <div className="lines" ref={end} role="log" aria-label="Conversation">
        <p className="line">{hello}</p>
        {talk.map((t) => <Fragment key={t.id}><p className="line me">{t.question}</p><p className="line">{t.answer}</p></Fragment>)}
        {waiting && <><p className="line me">{waiting}</p><p className="line typing" aria-label="Writing a reply"><i /><i /><i /></p></>}
      </div>
      {!talk.length && !waiting && <div className="row chips">{examples.map((x) => <button type="button" className="btn sm alt" key={x} disabled={busy} onClick={() => send(x)}>{x}</button>)}</div>}
      {notice}
      <form className="cmd" onSubmit={(e) => { e.preventDefault(); if (question.trim() && !busy) send(question.trim()); }}>
        <textarea rows="1" maxLength="500" aria-label="Your question about exams and events" placeholder="Type your question" value={question} onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form.requestSubmit(); } }} />
        <button className="btn" disabled={busy || !question.trim()}>Send</button>
      </form>
      <p className="mut note">{note}</p>
    </div>
  );
}

/* What a parent sees: the question box if the school switched it on, then one list of papers and events in date order. */
export function ChildEvents({ d, child, on, go }) {
  const papers = d.datesheet.flatMap((e) => e.papers.map((p) => ({ key: `p${e.name}${p.subject}${p.paper_date}`, day: p.paper_date, time: p.start_time, title: `${p.subject}: ${e.name}`, tag: "Exam", sub: [dayOf(p.paper_date), timeOf(p)].filter(Boolean).join(" · ") })));
  const events = d.events.map((e) => ({ key: `e${e.id}`, day: e.starts_on, time: e.start_time, title: e.title, tag: e.kind, note: e.details, sub: [daysOf(e), timeOf(e), e.place].filter(Boolean).join(" · ") }));
  const all = [...papers, ...events].sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time));
  return (
    <>
      {on && <AskDates path={`/parent/children/${child.id}/info`} hello={`Namaste! I am the school's AI assistant. Ask me anything about ${child.name.split(" ")[0]}'s exams or school events, in English or Hindi.`} examples={["When is the next exam?", "Which holidays are coming?", "अगली परीक्षा कब है?"]}
        note={<>Answers come from the school's own dates. For anything else, <button className="linkish" onClick={() => go("Messages")}>write to the school</button>.</>} />}
      <div className="card"><h3>Coming up</h3>
        {all.map(({ key, time, ...e }) => <Entry key={key} {...e} />)}
        {!all.length && <p className="mut">No exams or events are coming up.</p>}</div>
    </>
  );
}

const Copy = ({ text, label }) => {
  const [done, setDone] = useState(false);
  return <button className="btn sm alt" onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 2000); } catch { /* the text is on screen to copy by hand */ } }}>{done ? "Copied" : label}</button>;
};

/* For the owner: what a voice service needs so that it can answer the school's phone from the same dates. */
function Phone({ phone, reload }) {
  const [key, setKey] = useState("");
  const [sure, setSure] = useState(false);
  const { run, busy, notice } = useAction();
  const make = () => run(async () => { setSure(false); setKey((await api("/info/phone-key", { method: "POST" })).key); await reload(); });
  return (
    <div className="card"><div className="row between"><h3>Answer phone calls{phone.on && <span className="tag">{phone.used ? "Connected" : "Key made"}</span>}</h3></div>
      <p className="mut">A voice service such as Sarvam can answer calls with the same dates. Open an account there and follow these steps.</p>
      {notice}
      <div className="item"><b>1. The key</b>
        {key ? <><p className="keyline"><code>{key}</code><Copy text={key} label="Copy key" /></p><p className="mut">Copy it now. It is not shown again.</p></>
          : <p className="mut">{phone.on ? `Made on ${nice(phone.made.slice(0, 10))}. ${phone.used ? `Last used ${new Date(phone.used).toLocaleString("en-IN")}.` : "Not used yet."}` : "It lets the voice service read exam dates, events and notices, and nothing else."}</p>}
        <div className="row">{sure ? <><span>The old key stops working at once.</span><button className="btn sm" disabled={busy} onClick={make}>Make a new key</button><button className="btn sm alt" onClick={() => setSure(false)}>Keep the old one</button></>
          : <button className={`btn sm ${phone.on ? "alt" : ""}`} disabled={busy} onClick={() => (phone.on ? setSure(true) : make())}>{phone.on ? "Make a new key" : "Make a key"}</button>}
          {phone.on && !sure && <button className="btn sm alt" disabled={busy} onClick={() => run(async () => { await api("/info/phone-key/remove", { method: "POST" }); setKey(""); await reload(); })}>Disconnect</button>}</div></div>
      <div className="item"><div className="row between"><b>2. The greeting</b><Copy text={phone.greeting} label="Copy greeting" /></div><p className="mut">Create an agent from scratch and paste this into Greeting.</p><p>{phone.greeting}</p>
        <p className="mut">Then open Translations beside it and replace the Hindi and English lines with these. Callers hear these lines, so do not press Regenerate afterwards.</p>
        <div className="row between"><span>{phone.hindi}</span><Copy text={phone.hindi} label="Copy Hindi" /></div><div className="row between"><span>{phone.english}</span><Copy text={phone.english} label="Copy English" /></div></div>
      <div className="item"><div className="row between"><b>3. The instructions</b><Copy text={phone.instructions} label="Copy instructions" /></div><p className="mut">Paste these under the greeting.</p><details><summary>Read the instructions</summary><div className="pre">{phone.instructions}</div></details></div>
      <div className="item"><div className="row between"><b>4. The dates</b><Copy text={phone.command} label="Copy command" /></div><p className="mut">In Variables, add <code>school_dates</code>. In Tools, add an API Tool that runs when the call starts, and paste this command. Under Auth choose Bearer, then Create new secret, and paste the key there. Under Advanced, save <code>information</code> into <code>school_dates</code>. Last, type <code>@school_dates</code> at the end of the instructions and pick it from the list.</p>
        <p className="keyline"><code>{phone.command}</code></p></div>
      <div className="item"><b>5. The voice</b><p className="mut">In Settings, pick a warm Hinglish support voice at speed 1.0. Start in Hindi and remove every language except Hindi and English. Wait 10 seconds before asking a quiet caller if they are there, turn Voicemail off, and set the longest call to 5 minutes.</p></div>
      <div className="item"><b>6. Try it, then connect a number</b><p className="mut">Talk to it in the test panel first. That needs no phone number. When you like how it sounds, rent a number, connect it to the agent, and set the hours it may answer.</p></div>
    </div>
  );
}

export function Assistant({ me, go }) {
  const { data: d, error, reload } = useLoad("/info");
  const [cls, setCls] = useState("");
  const { classes } = useLists();
  const { run, busy, notice } = useAction();
  if (!d) return <Loading error={error} />;
  return (
    <>
      <h2>Assistant</h2>
      <div className="card"><div className="row between"><div><h3>Let parents ask in the parent app</h3><p className="mut">It answers from {d.exams} exam {d.exams === 1 ? "date sheet" : "date sheets"}, {d.events} {d.events === 1 ? "event" : "events"} and {d.notices} {d.notices === 1 ? "notice" : "notices"}. It knows no names, marks, fees or phone numbers of parents.</p></div>
        <button className="switch" role="switch" aria-checked={d.parents} aria-label="Let parents ask in the parent app" disabled={busy || !d.ready} onClick={() => run(async () => { await api("/info", { method: "PUT", body: { parents: !d.parents } }); await reload(); })}><i /></button></div>
        {notice}
        {!d.ready && <p className="mut">The assistant needs an OpenRouter or Anthropic key added to the server first.</p>}
        {d.ready && <p className="mut">Questions today: {d.today} of {d.daily}. Questions are counted, not kept.</p>}</div>
      {d.undated.length > 0 && <div className="card note amb"><b>{d.undated.length === 1 ? "1 exam has" : `${d.undated.length} exams have`} no date sheet yet</b>
        <p>{d.undated.slice(0, 6).map((e) => `${e.name}, Class ${classOf(e)}`).join("; ")}{d.undated.length > 6 ? " and others" : ""}. Until the papers have dates, parents and the assistant do not know about {d.undated.length === 1 ? "it" : "them"}.</p>
        <button className="btn sm" onClick={() => go("Exams")}>Open Exams</button></div>}
      {d.ready && <><h3>Try it as a parent</h3>
        <div className="form"><Pick label="Child's class" groups={[{ items: [...new Set(classes.map(classOf))] }]} value={cls} onPick={setCls} none="Not said" other={null} /></div>
        <AskDates key={cls} hello="Namaste! I am the school's AI assistant. Ask me anything about exams or school events, in English or Hindi." path="/info/ask" extra={{ class_name: cls }} examples={["When is the next exam?", "Is there a holiday this month?", "फीस कितनी बाकी है?"]} onAsked={reload} note="Ask it about fees or marks too: it should say it knows only exams, events and notices." /></>}
      <div className="card"><details><summary>Everything it knows right now</summary><div className="pre">{d.knows}</div></details></div>
      {d.phone && <Phone phone={d.phone} reload={reload} />}
    </>
  );
}
