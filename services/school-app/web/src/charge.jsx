/* The fees of a class, already ticked, shown wherever a student is added, admitted or charged later.
   The owner can untick one or change its amount and date. Everyone else sees what will be charged and can only leave all of it for later. */
import { useEffect, useRef, useState } from "react";
import { api, rs, nice } from "./lib.jsx";

/* Works inside a Form: the choice travels in a hidden field, and feesIn turns it back into what the server expects. */
export const feesIn = ({ fees, ...rest }) => (fees === undefined ? rest : { ...rest, fees: fees === "usual" ? fees : fees ? JSON.parse(fees) : null });
/* What to tell the person after saving. */
export const chargedText = (fees) => (fees?.count ? ` Charged ${rs(fees.total)}${fees.due ? `, the first due ${nice(fees.due)}` : ""}.` : fees ? " No fee was charged." : "");

export function FeesToCharge({ me, cls, section = "", joined = "", student = 0, title = "Fees to charge", onCount }) {
  const [found, setFound] = useState(null); // { for, set, lines } or { for, error }
  const [later, setLater] = useState(false);
  const [round, setRound] = useState(0);
  const box = useRef(null);
  const path = cls ? `/plans/for?${new URLSearchParams({ cls, section, ...(joined && { joined }), ...(student && { student }) })}` : "";
  useEffect(() => {
    if (!path) return undefined;
    // Waits for a pause, so a class that is being typed is not looked up letter by letter.
    let live = true;
    const timer = setTimeout(() => api(path).then((d) => live && setFound({ for: path, ...d }), (e) => live && setFound({ for: path, error: e.message })), 200);
    return () => { live = false; clearTimeout(timer); };
  }, [path, round]);
  useEffect(() => {
    // Cleared after a save: the next student starts from the usual fees again.
    const form = box.current?.closest("form");
    const reset = () => { setLater(false); setFound(null); setRound((n) => n + 1); };
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, []);
  const now = found?.for === path ? found : null;
  const lines = now?.lines || [];
  const owner = me.can.fees;
  const change = (i, more) => setFound((f) => ({ ...f, lines: f.lines.map((l, n) => (n === i ? { ...l, ...more } : l)) }));
  const ticked = lines.filter((l) => l.tick);
  const total = ticked.reduce((t, l) => t + Number(l.amount || 0), 0);
  useEffect(() => { onCount?.(ticked.length); }, [ticked.length]);
  const send = ticked.map(({ plan_id, period, part, parts, amount, due }) => ({ plan_id, period, part, parts, amount: Number(amount), due }));
  // Saved before the list has arrived, the usual fees are charged all the same.
  const value = !path || now?.error ? "" : !now ? "usual" : owner ? JSON.stringify(send) : later || !ticked.length ? "" : "usual";
  const what = (l) => <><b>{l.name}</b> <span className="mut">{l.period}{l.parts > 1 && ` · part ${l.part} of ${l.parts}`}</span></>;
  return (
    <fieldset className="tocharge" ref={box}>
      <legend>{title}</legend>
      <input type="hidden" name="fees" value={value} />
      {!path ? <p className="mut">Choose a class to see its fees.</p>
        : !now ? <p className="mut" role="status">Looking up the fees of this class…</p>
          : now.error ? <p className="err">{now.error} No fee will be charged with this. You can charge it later.</p>
            : !lines.length ? <p className="mut">{now.set ? "Everything for this class has already been charged." : <>No fee is set for this class yet, so nothing will be charged.{owner && <> Set one on the <a href="#/Fee%20structure">Fee structure</a> page.</>}</>}</p>
              : <>
                {owner && <div className="feehead mut" aria-hidden="true"><span>Fee</span><span>Amount (₹)</span><span>Due date</span></div>}
                {lines.map((l, i) => (
                  <div className={`feeline ${l.tick ? "" : "off"}`} key={`${l.plan_id}|${l.period}|${l.part}`}>
                    {owner ? <>
                      <label className="check"><input type="checkbox" checked={l.tick} onChange={(e) => change(i, { tick: e.target.checked })} /><span>{what(l)}{l.note && <small>{l.note}</small>}</span></label>
                      <input type="number" aria-label={`Amount of ${l.name} ${l.period}${l.parts > 1 ? ` part ${l.part}` : ""}`} min="1" required={l.tick} disabled={!l.tick} value={l.amount} onChange={(e) => change(i, { amount: e.target.value })} />
                      <input type="date" aria-label={`Due date of ${l.name} ${l.period}${l.parts > 1 ? ` part ${l.part}` : ""}`} required={l.tick} disabled={!l.tick} value={l.due} onChange={(e) => change(i, { due: e.target.value })} />
                    </> : <><span>{what(l)}{l.note && <small>{l.note}</small>}</span>{l.tick ? <><span className="num">{rs(l.amount)}</span><span className="mut">due {nice(l.due)}</span></> : <span className="mut">Not charged</span>}</>}
                  </div>
                ))}
                <p className="mut">{!ticked.length || later ? "Nothing will be charged now. The student will show as Not charged yet." : <>In all <b>{rs(total)}</b>, before any discount.</>}</p>
                {!owner && ticked.length > 0 && <label className="check"><input type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} />Do not charge now. The owner will charge it later.</label>}
              </>}
    </fieldset>
  );
}
