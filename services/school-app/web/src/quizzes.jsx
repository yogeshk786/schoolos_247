/* Online tests. A teacher writes multiple-choice questions and gives the test to a class.
   Each student takes it once from the parent app, against the clock, and sees the marks at once. */
import { useEffect, useRef, useState } from "react";
import { api, useLoad, useAction, Modal, Loading, nice, classOf } from "./lib.jsx";

const STATE = { draft: ["amb", "Draft"], open: ["", "With the class"], closed: ["plain", "Closed"] };
const blank = () => ({ question: "", options: ["", "", "", ""], answer: 0, marks: 1 });
const percent = (n) => `${n}%`;

/* Writing a test: its name, who it is for, and the questions one below the other. */
function Maker({ lists, onClose, onSaved }) {
  const [f, setF] = useState({ cls: lists.classes[0] || "", section: "", subject: lists.subjects[0] || "", title: "", minutes: 20, closes_on: "" });
  const [questions, setQuestions] = useState([blank()]);
  const { run, busy, notice } = useAction();
  const set = (key) => (e) => setF({ ...f, [key]: e.target.value });
  const change = (i, patch) => setQuestions(questions.map((q, n) => (n === i ? { ...q, ...patch } : q)));
  return (
    <Modal title="Write a test" onClose={onClose}>
      <div className="form">
        <label>Class<select value={f.cls} onChange={set("cls")}>{lists.classes.map((c) => <option key={c} value={c}>Class {c}</option>)}</select></label>
        <label>Section (empty: every section)<input value={f.section} onChange={set("section")} maxLength="12" placeholder="A" /></label>
        <label>Subject<input value={f.subject} onChange={set("subject")} list="quiz-subjects" required maxLength="60" /></label>
        <datalist id="quiz-subjects">{lists.subjects.map((s) => <option key={s} value={s} />)}</datalist>
        <label>Name of the test<input value={f.title} onChange={set("title")} required maxLength="100" placeholder="Fractions quiz" /></label>
        <label>Minutes allowed<input type="number" min="1" max="180" value={f.minutes} onChange={set("minutes")} /></label>
        <label>Last day to take it (optional)<input type="date" value={f.closes_on} onChange={set("closes_on")} /></label>
      </div>
      {questions.map((q, i) => (
        <div className="card question" key={i}>
          <div className="row between"><b>Question {i + 1}</b>
            <span className="row"><label className="inline">Marks<input type="number" min="1" max="20" value={q.marks} aria-label={`Marks for question ${i + 1}`} onChange={(e) => change(i, { marks: e.target.value })} /></label>
              {questions.length > 1 && <button className="btn sm alt" onClick={() => setQuestions(questions.filter((_, n) => n !== i))}>Remove</button>}</span></div>
          <textarea rows="2" maxLength="500" aria-label={`Question ${i + 1}`} placeholder="Write the question" value={q.question} onChange={(e) => change(i, { question: e.target.value })} />
          <p className="mut">Write the answers to choose from, and mark the correct one.</p>
          {q.options.map((o, n) => (
            <label className="row option" key={n}>
              <input type="radio" name={`correct-${i}`} checked={q.answer === n} aria-label={`Answer ${n + 1} is correct`} onChange={() => change(i, { answer: n })} />
              <input value={o} maxLength="200" aria-label={`Question ${i + 1}, answer ${n + 1}`} placeholder={`Answer ${n + 1}${n > 1 ? " (optional)" : ""}`} onChange={(e) => change(i, { options: q.options.map((x, k) => (k === n ? e.target.value : x)) })} />
            </label>))}
        </div>))}
      {notice}
      <div className="row">
        <button className="btn alt" disabled={questions.length >= 50} onClick={() => setQuestions([...questions, blank()])}>Add a question</button>
        <button className="btn" disabled={busy} onClick={() => run(async () => {
          // The correct answer is counted among the answers that are filled in, so an empty box above it does not shift it.
          const list = questions.map((q) => ({ question: q.question, marks: Number(q.marks) || 1, options: q.options.filter((o) => o.trim()), answer: q.options.slice(0, q.answer).filter((o) => o.trim()).length + (q.options[q.answer].trim() ? 0 : 99) }));
          await api("/quizzes", { method: "POST", body: { ...f, minutes: Number(f.minutes), questions: list } });
          await onSaved(); onClose();
        })}>Save as a draft</button>
      </div>
      <p className="mut">A draft is not shown to students. Read it through, then press Give to the class.</p>
    </Modal>
  );
}

/* One test: who took it and how they did, and how each question went. */
function Results({ id, onClose }) {
  const { data: d, error } = useLoad(`/quizzes/${id}`);
  return (
    <Modal title={d ? `${d.title} · Class ${classOf(d)} · ${d.subject}` : "Test"} onClose={onClose}>
      {!d ? <Loading error={error} /> : <>
        <div className="card figures three">
          <div className="figure"><span className="mut">Handed in</span><b className="num">{d.results.length} of {d.results.length + d.waiting.length}</b></div>
          <div className="figure"><span className="mut">Average</span><b className="num">{d.results.length ? percent(Math.round(d.results.reduce((t, r) => t + r.percent, 0) / d.results.length)) : "-"}</b></div>
          <div className="figure"><span className="mut">Out of</span><b className="num">{d.total} marks</b></div>
        </div>
        {d.results.length > 0 && <div className="wrap"><table className="cards"><tbody>
          <tr><th>Student</th><th>Marks</th><th>Percent</th><th></th></tr>
          {d.results.map((r) => <tr key={r.student_id}><td><b>{r.name}</b></td><td data-label="Marks">{r.score} of {d.total}</td><td data-label="Percent">{percent(r.percent)}</td><td>{r.late && <span className="tag amb">Handed in late</span>}</td></tr>)}
        </tbody></table></div>}
        {d.waiting.length > 0 && <p className="mut">Not taken yet: {d.waiting.join(", ")}.</p>}
        <h3 className="sub">Questions</h3>
        {d.questions.map((q, i) => (
          <div className="item" key={q.id}><b>{i + 1}. {q.question}</b> <span className="mut">({q.marks} mark{q.marks === 1 ? "" : "s"})</span>
            <div className="row choices">{q.options.map((o, n) => <span key={n} className={`tag ${n === q.answer ? "" : "plain"}`}>{o}{n === q.answer ? " (correct)" : ""}</span>)}</div>
            {d.results.length > 0 && <div className="mut">{percent(q.right)} of the students got this right.</div>}</div>))}
      </>}
    </Modal>
  );
}

export function OnlineTests() {
  const { data, error, reload } = useLoad("/quizzes");
  const lists = useLoad("/syllabus/classes");
  const [open, setOpen] = useState(null);
  const [making, setMaking] = useState(false);
  const { run, busy, notice } = useAction();
  if (!data || !lists.data) return <Loading error={error || lists.error} />;
  const act = (z, what, ask) => { if (!ask || confirm(ask)) run(async () => { await api(`/quizzes/${z.id}/${what}`, { method: "POST" }); await reload(); }); };
  return (
    <>
      <div className="row between"><h2>Online tests</h2>{lists.data.classes.length > 0 && <button className="btn" onClick={() => setMaking(true)}>Write a test</button>}</div>
      <div className="card">
        {notice}
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Test</th><th>Class</th><th>Questions</th><th>Handed in</th><th>Average</th><th></th><th></th></tr>
          {data.map((z) => (
            <tr key={z.id}><td><b>{z.title}</b><div className="mut">{z.subject} · {z.minutes} minutes{z.closes_on && ` · until ${nice(z.closes_on)}`}</div></td><td data-label="Class">{classOf(z)}</td>
              <td data-label="Questions">{z.questions} · {z.total} marks</td><td data-label="Handed in">{z.done}</td><td data-label="Average">{z.done ? percent(z.average) : "-"}</td>
              <td><span className={`tag ${STATE[z.state][0]}`}>{STATE[z.state][1]}</span></td>
              <td className="acts"><button className="btn sm alt" onClick={() => setOpen(z.id)}>Open</button>{" "}
                {z.state === "draft" && <><button className="btn sm" disabled={busy} onClick={() => act(z, "publish", `Give "${z.title}" to Class ${classOf(z)} now? After this it cannot be changed.`)}>Give to the class</button>{" "}
                  <button className="btn sm alt" disabled={busy} onClick={() => act(z, "delete", `Delete the draft "${z.title}"?`)}>Delete</button></>}
                {z.state === "open" && <button className="btn sm alt" disabled={busy} onClick={() => act(z, "close", `Close "${z.title}"? Students who have not started will no longer be able to take it.`)}>Close</button>}</td></tr>))}
        </tbody></table></div>
        {!data.length && <p className="mut">No tests yet. Press Write a test, add the questions, then give it to the class. Students take it from the Tests tab of the parent app.</p>}
      </div>
      {making && <Maker lists={lists.data} onClose={() => setMaking(false)} onSaved={reload} />}
      {open && <Results id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/* ---------- the student's side, inside the parent app ---------- */
const clock = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, s) % 60).padStart(2, "0")}`;

function Review({ r, onBack }) {
  return (
    <div className="card"><div className="row between"><h3>{r.title}: {r.score} of {r.total} marks</h3><button className="btn sm alt" onClick={onBack}>Back to tests</button></div>
      {r.late && <p className="mut">This was handed in after the time was up.</p>}
      {r.review.map((q, i) => (
        <div className="item" key={i}><b>{i + 1}. {q.question}</b>
          <div className="choices column">{q.options.map((o, n) => (
            <span key={n} className={`tag ${n === q.correct ? "" : n === q.yours ? "red" : "plain"}`}>{o}{n === q.correct ? " (correct answer)" : n === q.yours ? " (your answer)" : ""}</span>))}</div>
          {q.yours === null && <div className="mut">Not answered.</div>}</div>))}
    </div>
  );
}

/* The test itself: the clock at the top, one question after another, and Hand in at the end. It hands itself in when the time is up. */
function Sitting({ sheet, path, onDone }) {
  const [answers, setAnswers] = useState(() => sheet.questions.map(() => null));
  const [left, setLeft] = useState(sheet.seconds_left);
  const { run, busy, notice } = useAction();
  const sent = useRef(false);
  const latest = useRef(answers);
  latest.current = answers;
  const hand = () => { if (sent.current) return; sent.current = true; run(async () => { try { onDone(await api(`${path}/submit`, { method: "POST", body: { answers: latest.current } })); } catch (e) { sent.current = false; throw e; } }); };
  useEffect(() => { const tick = setInterval(() => setLeft((s) => s - 1), 1000); return () => clearInterval(tick); }, []);
  useEffect(() => { if (left <= 0) hand(); }, [left]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = answers.filter((a) => a === null).length;
  return (
    <div className="card sitting">
      <div className="row between timer"><h3>{sheet.title}</h3><b className={left < 60 ? "minus" : ""} role="timer">Time left {clock(left)}</b></div>
      {sheet.questions.map((q, i) => (
        <fieldset className="item" key={i}><legend>{i + 1}. {q.question} <span className="mut">({q.marks} mark{q.marks === 1 ? "" : "s"})</span></legend>
          {q.options.map((o, n) => <label className="check" key={n}><input type="radio" name={`q-${i}`} checked={answers[i] === n} onChange={() => setAnswers(answers.map((a, k) => (k === i ? n : a)))} />{o}</label>)}
        </fieldset>))}
      {notice}
      <button className="btn" disabled={busy} onClick={() => { if (!open || confirm(`${open} question${open === 1 ? " is" : "s are"} not answered. Hand in anyway?`)) hand(); }}>Hand in</button>
    </div>
  );
}

export function ChildTests({ child }) {
  const base = `/parent/children/${child.id}/quizzes`;
  const { data, error, reload } = useLoad(base);
  const [sheet, setSheet] = useState(null);
  const [result, setResult] = useState(null);
  const { run, busy, notice } = useAction();
  if (!data) return <Loading error={error} />;
  if (sheet) return <Sitting sheet={sheet} path={`${base}/${sheet.id}`} onDone={(r) => { setSheet(null); setResult({ ...r, title: sheet.title }); reload(); }} />;
  if (result) return <Review r={result} onBack={() => setResult(null)} />;
  return (
    <div className="card"><h3>Tests</h3>
      {notice}
      {data.map((z) => (
        <div className="row between item" key={z.id}>
          <div><b>{z.title}</b> <span className="tag plain">{z.subject}</span>
            <div className="mut">{z.questions} questions · {z.minutes} minutes · {z.total} marks{z.closes_on && ` · until ${nice(z.closes_on)}`}</div></div>
          {z.status === "done"
            ? <span className="row"><span className="tag">{z.score} of {z.total}</span><button className="btn sm alt" disabled={busy} onClick={() => run(async () => setResult(await api(`${base}/${z.id}/result`)))}>See answers</button></span>
            : <button className="btn sm" disabled={busy} onClick={() => { if (z.status === "started" || confirm(`Start "${z.title}"? The clock starts now and runs for ${z.minutes} minutes. It can be taken only once.`)) run(async () => setSheet(await api(`${base}/${z.id}/start`, { method: "POST" }))); }}>{z.status === "started" ? "Carry on" : "Start"}</button>}
        </div>))}
      {!data.length && <p className="mut">No tests have been set for this class.</p>}
    </div>
  );
}
