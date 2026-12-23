import { useCallback, useEffect, useRef, useState } from "react";

export async function api(path, { method = "GET", body } = {}) {
  const res = await fetch((import.meta.env.VITE_API_BASE || "/api") + path, {
    method,
    headers: method === "GET" ? {} : { "Content-Type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body || {}),
  }).catch(() => { throw new Error("No internet connection. Check it and try again."); });
  // A sign-in that has run out: go back to the sign-in screen instead of leaving a dead page.
  if (res.status === 401 && !/(login|\/me)$/.test(path)) location.reload();
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || "Request failed."), { status: res.status });
  return data;
}

export function useLoad(path) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const reload = useCallback(() => api(path).then((d) => { setData(d); setError(""); }).catch((e) => setError(e.message)), [path]);
  useEffect(() => { setData(null); reload(); }, [reload]);
  return { data, error, reload };
}

/* Runs one action at a time, so a double click cannot record a payment twice. */
export function useAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const run = async (fn) => {
    if (running.current) return;
    running.current = true;
    setBusy(true); setError(""); setDone("");
    try {
      setDone((await fn()) || "");
    } catch (e) {
      setError(e.message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const notice = <>{error && <p className="err" role="alert">{error}</p>}{done && <p className="ok" role="status">{done}</p>}</>;
  return { run, busy, notice };
}

/* A form that hands its fields to onSubmit as an object. */
export function Form({ onSubmit, button, children, reset = true }) {
  const { run, busy, notice } = useAction();
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      const form = e.target;
      run(async () => {
        const message = await onSubmit(Object.fromEntries(new FormData(form)));
        if (reset) form.reset();
        return message;
      });
    }}>
      {children}
      {notice}
      <button className="btn" disabled={busy}>{button}</button>
    </form>
  );
}

export const Field = ({ label, name, options, ...rest }) => (
  <label>{label}
    {options
      ? <select name={name} {...rest}>{options.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o}>{o}</option>))}</select>
      : <input name={name} {...rest} />}
  </label>
);

export const Modal = ({ title, onClose, children }) => (
  <div className="modal" role="dialog" aria-label={title}>
    <div>
      <div className="row between"><h3>{title}</h3><button className="btn sm alt noprint" onClick={onClose}>Close</button></div>
      {children}
    </div>
  </div>
);

export const Loading = ({ error }) => <p className={error ? "err" : "mut"}>{error || "Loading…"}</p>;
export const rs = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");
export const nice = (s) => (s ? new Date(s + "T00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
export const classOf = (s) => s.cls + (s.section ? `-${s.section}` : "");
export const byClass = (a, b) => a.localeCompare(b, undefined, { numeric: true });
export const waLink = (phone, body) => `https://wa.me/${phone}?text=${encodeURIComponent(body)}`;
