/* Taking a fee payment in three steps, with a last check before anything is saved. */
import { useState } from "react";
import { api, useLoad, useAction, Loading, rs, classOf, waLink } from "./lib.jsx";

const MODES = ["Cash", "UPI", "Cheque", "Bank transfer", "Online"];
const Steps = ({ at }) => <div className="steps">{["1. Find student", "2. Amount", "3. Check and save"].map((s, i) => <span key={s} className={i === at ? "on" : ""}>{s}</span>)}</div>;

export function CollectFee() {
  const { data, error, reload } = useLoad("/students?view=owing");
  const [search, setSearch] = useState("");
  const [student, setStudent] = useState(null);
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("Cash");
  const [ref, setRef] = useState("");
  const [checking, setChecking] = useState(false);
  const [saved, setSaved] = useState(null);
  const { run, busy, notice } = useAction();
  if (!data) return <Loading error={error} />;
  const restart = () => { setStudent(null); setSearch(""); setAmount(""); setMode("Cash"); setRef(""); setChecking(false); setSaved(null); };
  const value = Number(amount);
  const valid = Number.isInteger(value) && value > 0 && student && value <= student.balance;

  if (saved) return (
    <div className="card"><h2>Payment saved</h2>
      <p>{rs(saved.amount)} received from <b>{student.name}</b>. Receipt number <b>{saved.receiptNo}</b>.</p>
      <div className="row">
        {saved.message?.status === "ready" && <a className="btn" target="_blank" rel="noreferrer" href={waLink(saved.message.phone, saved.message.body)} onClick={() => run(() => api(`/messages/${saved.message.id}/sent`, { method: "POST" }))}>Send receipt on WhatsApp</a>}
        <button className="btn alt" onClick={restart}>Collect another fee</button>
      </div>{notice}
    </div>
  );

  if (!student) {
    const q = search.trim().toLowerCase();
    const matches = data.filter((s) => s.balance > 0 && (!q || `${s.name} ${s.parent} ${s.phone} ${classOf(s)} ${s.enrolment_no}`.toLowerCase().includes(q)));
    const found = matches.slice(0, 12);
    return (
      <>
        <h2>Collect a fee</h2><Steps at={0} />
        <div className="card">
          <label className="big">Type the student's name, parent's name or phone number<input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          {found.map((s) => <button className="pick" key={s.id} onClick={() => { setStudent(s); setAmount(String(s.balance)); }}><span><b>{s.name}</b><br /><span className="mut">Class {classOf(s)} · {s.parent}</span></span><b>{rs(s.balance)}</b></button>)}
          {matches.length > found.length && <p className="mut">Showing {found.length} of {matches.length}. Type more of the name to find others.</p>}
          {!found.length && <p>{q ? "No student with a pending fee matches this." : "No student has a pending fee."}</p>}
        </div>
      </>
    );
  }

  return (
    <>
      <h2>Collect a fee</h2><Steps at={checking ? 2 : 1} />
      <div className="card">
        <div className="row between"><span><b>{student.name}</b> · Class {classOf(student)} · {student.parent}</span><button className="btn sm alt" disabled={busy} onClick={restart}>Choose another student</button></div>
        <p>Total pending: <b>{rs(student.balance)}</b></p>
        {!checking ? (
          <>
            <label>How much did they pay? (₹)<input className="big" type="number" inputMode="numeric" min="1" max={student.balance} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            {amount !== "" && !valid && <p className="err">Type a whole number from 1 to {student.balance}.</p>}
            <div>How did they pay?</div>
            <div className="choice">{MODES.map((m) => <button key={m} className={`btn ${m === mode ? "" : "alt"}`} aria-pressed={m === mode} onClick={() => setMode(m)}>{m}</button>)}</div>
            {mode !== "Cash" && <label>Transaction or cheque number (if you have it)<input value={ref} onChange={(e) => setRef(e.target.value)} /></label>}
            <button className="btn" disabled={!valid} onClick={() => setChecking(true)}>Next: check</button>
          </>
        ) : (
          <>
            <p className="num">{rs(value)}</p>
            <p>from <b>{student.name}</b> by <b>{mode}</b>{mode !== "Cash" && ref && ` (${ref})`}. Still pending after this: <b>{rs(student.balance - value)}</b>.</p>
            {notice}
            <div className="row">
              <button className="btn" disabled={busy} onClick={() => run(async () => {
                const r = await api(`/students/${student.id}/payments`, { method: "POST", body: { amount: value, mode, ref: mode === "Cash" ? "" : ref } });
                setSaved({ ...r, amount: value });
                reload();
              })}>Yes, save payment</button>
              <button className="btn alt" disabled={busy} onClick={() => setChecking(false)}>Go back</button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
