import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import logo from "./logo.png";

export const Logo = () => <img className="brandmark" src={logo} alt="" />;

/* The logo filling with blue from the bottom up, like water. Shown while anything is loading or saving. */
export function Water({ size = 72, label = "Loading…" }) {
  return (
    <span className="water" role="status" style={{ "--s": `${size}px` }}>
      <span className="water-mark"><img src={logo} alt="" /><img className="fill" src={logo} alt="" /></span>
      <span className="hide">{label}</span>
    </span>
  );
}
export const Splash = () => <div className="loading full"><Water size={96} /></div>;

/* ---------- phones ----------
 * One answer for the whole app to "is this a phone?": a narrow window, or a small touch screen held either way, so turning
 * the phone never changes the page under a half-filled form. It is also kept on <html> as the class "phone" for the styles.
 */
const small = () => document.documentElement.clientWidth <= 860 || (matchMedia("(pointer:coarse)").matches && Math.min(screen.width, screen.height) <= 600);
const phone = { on: false, tell: new Set() };
function measure() {
  if (matchMedia("print").matches) return; // a narrow sheet of paper is not a phone
  const on = small();
  document.documentElement.classList.toggle("phone", on);
  if (on === phone.on) return;
  phone.on = on;
  for (const tell of [...phone.tell]) tell();
}
measure();
addEventListener("resize", measure);
const watchPhone = (tell) => { phone.tell.add(tell); return () => phone.tell.delete(tell); };
export const usePhone = () => useSyncExternalStore(watchPhone, () => phone.on);

/* Marks typed but not saved yet. They are kept while the person looks at another page, and come back when they return. */
const drafts = new Map();
const NOTHING = {};
export function useDraft(key) {
  const [, redraw] = useState(0);
  const set = (value) => { if (Object.keys(value).length) drafts.set(key, value); else drafts.delete(key); redraw((n) => n + 1); };
  return [drafts.get(key) || NOTHING, set];
}

/* ---------- live updates ----------
 * Every open screen asks the server one small question every few seconds: has anything in this school changed?
 * The answer is a number. When it moves, whatever is on the screen fetches its data again, quietly: nothing blinks,
 * and anything half typed stays as it is. A hidden tab asks nothing, and looks the moment it is shown again.
 * The same answer names the version of the app now online, so an open tab moves to a new version by itself.
 */
const API = import.meta.env.VITE_API_BASE || "/api";
const BUILD = typeof __BUILD__ === "string" ? __BUILD__ : "";
const live = { path: null, v: null, seenAt: 0, every: 5, timer: 0, fails: 0, online: true, activeAt: Date.now(), newer: "", looking: false };
const watchers = new Set();
const states = new Set();
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("school247-live") : null;

function setOnline(online) {
  if (online) live.fails = 0;
  if (live.online === online) return;
  live.online = online;
  for (const tell of [...states]) tell(online);
}
/* Moves an open tab to the new version when that cannot disturb anyone: the tab is out of sight, or nothing is open or being typed. */
function update() {
  if (!live.newer || drafts.size || sessionStorage.getItem("school247-updated-to") === live.newer) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
  const resting = !document.querySelector(".modal") && !typing && Date.now() - live.activeAt > 20000;
  if (!document.hidden && !resting) return;
  sessionStorage.setItem("school247-updated-to", live.newer); // tried once for this version, so a stale copy cannot cause a loop
  location.reload();
}
async function look() {
  if (!live.path || document.hidden || live.looking) return;
  live.looking = true;
  try {
    const res = await fetch(API + live.path, { cache: "no-store" });
    if (res.status === 401) return location.reload(); // signed out somewhere else: show the sign-in screen
    if (!res.ok) throw new Error("no answer");
    const d = await res.json();
    live.every = d.every || 5;
    setOnline(true);
    const moved = live.v !== null && d.v !== live.v;
    live.v = d.v;
    live.seenAt = Date.now();
    if (moved) for (const refresh of [...watchers]) refresh();
    if (BUILD && d.build && d.build !== BUILD) live.newer = d.build;
    update();
  } catch {
    if (++live.fails >= 2) setOnline(false);
  } finally {
    live.looking = false;
  }
}
/* Often while someone is using the screen, less often once it has been left alone. */
function schedule() {
  clearTimeout(live.timer);
  if (!live.path) return;
  const idle = Date.now() - live.activeAt;
  live.timer = setTimeout(() => look().then(schedule), live.every * 1000 * (idle < 90000 ? 1 : idle < 600000 ? 4 : 12));
}
const lookNow = () => look().then(schedule);
let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  document.addEventListener("visibilitychange", () => (document.hidden ? update() : lookNow()));
  addEventListener("focus", lookNow);
  addEventListener("online", lookNow);
  addEventListener("offline", () => setOnline(false));
  const active = () => { const rested = Date.now() - live.activeAt > 90000; live.activeAt = Date.now(); if (rested) lookNow(); };
  addEventListener("pointerdown", active, { passive: true });
  addEventListener("keydown", active, { passive: true });
  // Another tab of this browser just changed something: no need to wait for the next look.
  if (channel) channel.onmessage = lookNow;
}
/* Starts asking. path is "/live" for staff and "/parent/live" for parents. */
export function startLive(path) {
  wire();
  if (live.path !== path) { live.path = path; live.v = null; kept.clear(); }
  lookNow();
}
export function stopLive() { live.path = null; live.v = null; kept.clear(); clearTimeout(live.timer); }
/* Calls refresh whenever the school's data has changed. gap is the least number of seconds between two calls. Returns how to stop. */
export function onLive(refresh, gap = 0) {
  let last = 0;
  const run = () => { if (Date.now() - last < gap * 1000) return; last = Date.now(); refresh(); };
  watchers.add(run);
  return () => watchers.delete(run);
}
/* After this screen changed something itself: tell this browser's other tabs, and look again at once. */
function changedHere() {
  channel?.postMessage("changed");
  setTimeout(lookNow, 120);
}
/* true while the server can be reached. */
export function useOnline() {
  const [online, setOnline_] = useState(live.online);
  useEffect(() => { states.add(setOnline_); setOnline_(live.online); return () => states.delete(setOnline_); }, []);
  return online;
}

export async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: method === "GET" ? {} : { "Content-Type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body || {}),
  }).catch(() => { throw new Error("No internet connection. Check it and try again."); });
  // A sign-in that has run out: go back to the sign-in screen instead of leaving a dead page.
  if (res.status === 401 && !/(login|\/me)$/.test(path)) location.reload();
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || "Request failed."), { status: res.status });
  if (method !== "GET") {
    kept.clear();
    if (!/\/(login|logout|activate)$/.test(path)) changedHere();
  }
  return data;
}

/* ---------- screens that open at once ----------
 * What each screen showed last, in this tab's memory only. It is shown again only while the last count of changes
 * heard from the server is still the one it was loaded under, and the screen asks the server at once all the same,
 * so a change made a moment ago elsewhere follows within a second. Anything saved here, a sign-in and a sign-out
 * all empty it. */
const kept = new Map();
function keep(path, v, data) {
  if (v === null || v !== live.v) return;
  kept.delete(path);
  kept.set(path, { v, text: JSON.stringify(data) });
  if (kept.size > 40) kept.delete(kept.keys().next().value);
}
function still(path) {
  const k = kept.get(path);
  return k && k.v === live.v && live.online && Date.now() - live.seenAt < 20000 ? k.text : null;
}

/* Loads what a screen shows, and loads it again by itself whenever the school's data changes.
   A quiet reload that fails keeps what is on the screen: the last good view is better than an error. */
export function useLoad(path, { gap = 0 } = {}) {
  const [data, setData] = useState(() => JSON.parse(still(path)));
  const [error, setError] = useState("");
  const shown = useRef(null); // the kept copy now on screen, so an answer that says the same does not disturb it
  const wanted = useRef(path);
  const get = useCallback(() => {
    const v = live.v;
    return api(path).then((d) => {
      keep(path, v, d);
      if (wanted.current !== path) return; // the screen has moved on to something else since
      const same = shown.current !== null && shown.current === JSON.stringify(d);
      shown.current = null;
      if (!same) setData(d);
      setError("");
    });
  }, [path]);
  const reload = useCallback(() => get().catch((e) => { if (wanted.current === path) setError(e.message); }), [get, path]);
  useEffect(() => { wanted.current = path; shown.current = still(path); setData(JSON.parse(shown.current)); reload(); }, [reload]);
  useEffect(() => onLive(() => get().catch(() => {}), gap), [get, gap]);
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
  const notice = <>{busy && <Water size={36} label="Please wait…" />}{error && <p className="err" role="alert">{error}</p>}{done && <p className="ok" role="status">{done}</p>}</>;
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
      {button && <button className="btn" disabled={busy}>{button}</button>}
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

/* Open pop-ups, newest last, so Escape and Tab only act on the one in front. */
const openModals = [];
/* Settles once the last step back in the browser's history is finished, so that a pop-up opening right after another is not closed by it. */
let stepped = Promise.resolve();

export function Modal({ title, onClose, children }) {
  const box = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const own = box.current;
    const before = document.activeElement;
    openModals.push(own);
    document.body.style.overflow = "hidden";
    own.focus();
    const key = (e) => {
      if (openModals.at(-1) !== own) return;
      if (e.key === "Escape") { e.preventDefault(); close.current(); }
      if (e.key !== "Tab") return;
      const stops = [...own.querySelectorAll("a[href],button,input,select,textarea,summary")].filter((el) => !el.disabled && el.offsetParent);
      const edge = e.shiftKey ? stops[0] : stops.at(-1);
      if (!own.contains(document.activeElement) || document.activeElement === edge || (e.shiftKey && document.activeElement === own)) {
        e.preventDefault();
        (e.shiftKey ? stops.at(-1) : stops[0])?.focus();
      }
    };
    addEventListener("keydown", key);
    return () => {
      removeEventListener("keydown", key);
      openModals.splice(openModals.indexOf(own), 1);
      if (!openModals.length) document.body.style.overflow = "";
      before?.focus?.();
    };
  }, []);
  // On a phone the Back button closes the pop-up in front, as it does in any other app, instead of leaving the page.
  useEffect(() => {
    if (!phone.on) return undefined;
    const id = Math.random();
    let [here, open] = [true, false];
    const start = setTimeout(() => stepped.then(() => { if (here) { history.pushState({ sheet: id }, ""); open = true; } }));
    const back = () => { if (open && history.state?.sheet !== id && openModals.at(-1) === box.current) close.current(); };
    addEventListener("popstate", back);
    return () => {
      here = false;
      clearTimeout(start);
      removeEventListener("popstate", back);
      if (history.state?.sheet !== id) return;
      stepped = new Promise((done) => { addEventListener("popstate", done, { once: true }); setTimeout(done, 400); });
      history.back();
    };
  }, []);
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
      <div ref={box} tabIndex="-1">
        <div className="row between"><h3>{title}</h3><button className="btn sm alt noprint" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  );
}

/* The screen is kept in the address (#/Students), so refresh, Back and bookmarks work. */
const readRoute = () => {
  try {
    const [page = "", sub = ""] = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
    return { page, sub };
  } catch { return { page: "", sub: "" }; }
};
/*
 * After a new version is put online, a tab that stays open would keep running the old one for days and
 * never show new pages. So when the person moves to another page, at most once in five minutes, the newest
 * version is looked up and, if it differs, the tab reloads into it. The address already holds the page they asked for.
 */
const loaded = [...document.scripts].map((s) => s.src).find((s) => /\/assets\/index-[\w-]+\.js$/.test(s));
let lookedAt = Date.now();
async function reloadIfNewer() {
  // Moving to another page is a natural moment to pick up a new version that is already known about.
  if (drafts.size) return; // a reload would lose marks that are typed and not saved
  if (live.newer && sessionStorage.getItem("school247-updated-to") !== live.newer) { sessionStorage.setItem("school247-updated-to", live.newer); return location.reload(); }
  if (!loaded || Date.now() - lookedAt < 5 * 60000) return;
  lookedAt = Date.now();
  try {
    const page = await (await fetch(location.pathname, { cache: "no-store" })).text();
    const latest = page.match(/assets\/index-[\w-]+\.js/)?.[0];
    if (latest && !loaded.endsWith(latest)) location.reload();
  } catch { /* offline: looked up again later */ }
}

export function useRoute() {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const changed = () => { setRoute(readRoute()); scrollTo(0, 0); reloadIfNewer(); };
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
  }, []);
  const go = useCallback((page, sub) => { location.hash = "/" + [page, sub].filter(Boolean).map(encodeURIComponent).join("/"); }, []);
  return { ...route, go };
}

/* Long lists are drawn 50 rows at a time. Searching still looks through all of them. */
export function useShown(list, resetKey) {
  const [limit, setLimit] = useState(50);
  useEffect(() => { setLimit(50); }, [resetKey]);
  const more = list.length > limit && (
    <p className="row"><span className="mut">Showing {limit} of {list.length}.</span><button className="btn sm alt" onClick={() => setLimit(limit + 50)}>Show 50 more</button></p>
  );
  return [list.slice(0, limit), more];
}

export const Loading = ({ error }) => (error ? <p className="err">{error}</p> : <div className="loading"><Water /></div>);
export const rs = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");
/* How much of the month's allowance on School247's WhatsApp number a school has used. */
export function Usage({ u }) {
  const share = Math.min(100, Math.round((u.used / Math.max(u.allowance, 1)) * 100));
  const over = u.left <= 0;
  return (
    <div className={`usage ${over ? "red" : share >= 80 ? "amb" : ""}`}>
      <div className="row between"><span><b>{u.used.toLocaleString("en-IN")}</b> of {u.allowance.toLocaleString("en-IN")} WhatsApp messages used this month</span>
        <span className="mut">Starts again on {nice(u.resets)}</span></div>
      <div className="bar"><i style={{ width: `${share}%` }} /></div>
      {over ? <p className="err">This month's allowance is used up. New messages wait in Messages for a tap until {nice(u.resets)}. Ask School247 if you need more.</p>
        : share >= 80 && <p className="mut">Most of this month's allowance is used.</p>}
    </div>
  );
}
export const nice = (s) => (s ? new Date(s + "T00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
export const dayOf = (s) => (s ? new Date(s + "T00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "");
/* A day the way people say it: Today, Tomorrow, or Thu, 31 Dec. */
export const dayName = (day, today) => ({ 0: "Today", 1: "Tomorrow", [-1]: "Yesterday" })[Math.round((Date.parse(day) - Date.parse(today)) / 864e5)] || new Date(day + "T00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
export const clock = (t) => new Date(`2000-01-01T${t}`).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
export const timeOf = (p) => (p.start_time ? clock(p.start_time) + (p.end_time ? ` to ${clock(p.end_time)}` : "") : "");
export const classOf = (s) => s.cls + (s.section ? `-${s.section}` : "");
export const byClass = (a, b) => a.localeCompare(b, undefined, { numeric: true });
export const waLink = (phone, body) => `https://wa.me/${phone}?text=${encodeURIComponent(body)}`;

/* ---------- attachments ---------- */
export const fileUrl = (id, parent = false) => `${API}${parent ? "/parent" : ""}/files/${id}`;

/* Gets a chosen file ready to send. A photo is made smaller first, so it is quick to send on a phone. Nothing chosen gives null. */
export async function toUpload(file) {
  if (!file || !file.size) return null;
  const base64 = (blob) => new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result).split(",")[1]);
    r.onerror = () => fail(new Error("The file could not be read."));
    r.readAsDataURL(blob);
  });
  if (file.type.startsWith("image/")) {
    const img = await createImageBitmap(file).catch(() => null);
    if (!img) throw new Error("That picture could not be opened. Choose a JPG or PNG.");
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // so a see-through picture does not turn black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.8));
    return { name: file.name.replace(/\.\w+$/, "") + ".jpg", mime: "image/jpeg", data: await base64(blob) };
  }
  if (file.type !== "application/pdf") throw new Error("Choose a PDF or a photo.");
  if (file.size > 1_300_000) throw new Error("That PDF is too large. Keep it under 1.3 MB.");
  return { name: file.name, mime: "application/pdf", data: await base64(file) };
}

/* A student's photo: cut to passport shape around the middle, a little above centre where a face is, and made small. */
export async function toPhoto(file) {
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) throw new Error("That picture could not be opened. Choose a JPG or PNG photo.");
  const [w, h] = [400, 500];
  const cut = Math.min(img.width / w, img.height / h);
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, (img.width - w * cut) / 2, (img.height - h * cut) * 0.35, w * cut, h * cut, 0, 0, w, h);
  const data = canvas.toDataURL("image/jpeg", 0.82).split(",")[1];
  return { name: "photo.jpg", mime: "image/jpeg", data };
}

/* Sends one file to be kept with a record. */
export const attach = async (kind, refId, file, label = "") => {
  const ready = await toUpload(file);
  if (ready) await api("/files", { method: "POST", body: { kind, ref_id: refId, label, file: ready } });
  return Boolean(ready);
};

/* Links to the files kept with a record. */
export const Files = ({ list, parent, onRemove }) => (list?.length ? (
  <div className="files">{list.map((f) => <span className="file" key={f.id}>
    <a href={fileUrl(f.id, parent)} target="_blank" rel="noreferrer">{f.label ? `${f.label}: ` : ""}{f.name}</a>
    {onRemove && <button type="button" className="x" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f)}>×</button>}
  </span>)}</div>) : null);
export const FileField = ({ label = "Attach a PDF or photo (optional)", name = "file" }) => <label>{label}<input type="file" name={name} accept="application/pdf,image/*" /></label>;
