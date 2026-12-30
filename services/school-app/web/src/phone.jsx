/* What a phone screen is made of: a bar at the top, tabs at the bottom, rows wide enough for a thumb, and the day's classes.
   The parent app and the teacher's app are both put together from these. */
import { useEffect, useRef, useState } from "react";
import { Modal, usePhone, clock, dayName } from "./lib.jsx";
import { Icon } from "./icons.jsx";

/* The top of the screen: where you are, a way back, and at most two buttons. lead takes the place of the title. */
export const Bar = ({ title, sub, onBack, lead, children }) => (
  <div className="phonebar noprint">
    {onBack && <button className="round" aria-label="Back" onClick={onBack}><Icon name="back" /></button>}
    {lead || <div className="phonebar-title"><h1>{title}</h1>{sub && <small>{sub}</small>}</div>}
    {children}
  </div>
);

export const Badge = ({ n }) => (n > 0 ? <i className="badge">{n > 9 ? "9+" : n}</i> : null);

/* The pages used most, always under the thumb. Pressing the tab you are on goes back to the top of the page. */
export const Tabs = ({ items, current, go }) => (
  <div className="tabbar noprint" role="navigation" aria-label="Main pages">
    {items.map(({ page, label = page, icon = page, count = 0 }) => (
      <button key={page} className={page === current ? "on" : ""} aria-current={page === current ? "page" : undefined} aria-label={count ? `${label}, ${count} new` : undefined}
        onClick={() => (page === current ? scrollTo({ top: 0, behavior: "smooth" }) : go(page))}>
        <span className="tabicon"><Icon name={icon} /><Badge n={count} /></span>{label}</button>))}
  </div>
);

/* A row that opens something. The whole row is the button. */
export const Go = ({ icon, picture, tone = "", title, sub, end, ...rest }) => (
  <button type="button" className="go" {...rest}>
    {picture || (icon && <span className={`chip ${tone}`}><Icon name={icon} /></span>)}
    <span className="go-text"><b>{title}</b>{sub && <small>{sub}</small>}</span>{end}<Icon name="next" />
  </button>
);

/* A titled part of a page, with a link to the page that has all of it. */
export const Block = ({ title, onMore, more = "See all", children }) => (
  <section className="block"><div className="row between"><h3>{title}</h3>{onMore && <button type="button" className="more" onClick={onMore}>{more}</button>}</div>{children}</section>
);

/* Small pictures that lead to the other pages, four to a row. */
export const Shortcuts = ({ items, go }) => (
  <div className="card shortcuts">{items.map(({ page, label = page, icon = page, count = 0 }) => (
    <button key={page} onClick={() => go(page)}><span className="tabicon"><Icon name={icon} /><Badge n={count} /></span>{label}</button>))}</div>
);

/* When something must be done by. Today and tomorrow stand out. */
export const Due = ({ day, today }) => { const name = dayName(day, today); return <span className={`tag ${name === "Today" || name === "Tomorrow" ? "amb" : "plain"}`}>{name}</span>; };

/* A row with a switch, for a choice that is either on or off. */
export const Toggle = ({ icon, title, on, onChange }) => (
  <div className="go"><span className="chip"><Icon name={icon} /></span><span className="go-text"><b>{title}</b></span>
    <button type="button" className="switch" role="switch" aria-checked={on} aria-label={title} onClick={onChange}><i /></button></div>
);

/* A short line that says something worked, after the sheet it was done in has closed. */
let show = null;
export const say = (text) => { if (text) show?.({ text, at: Date.now() }); };
export function Said() {
  const [said, setSaid] = useState(null);
  useEffect(() => { show = setSaid; return () => { show = null; }; }, []);
  useEffect(() => { if (!said) return undefined; const t = setTimeout(() => setSaid(null), 4500); return () => clearTimeout(t); }, [said]);
  return <div className="toast-place noprint" role="status">{said && <p className="toast" key={said.at}><Icon name="check" />{said.text}</p>}</div>;
}

/* Something to write and send. On a computer it is a card on the page. On a phone it is a button that opens the same form in a sheet,
   so what is already there comes first. children gets a function to call with the words that say it worked. */
export function Compose({ title, button = title, children }) {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  if (!phone) return <div className="card"><h3>{title}</h3>{children((text) => text)}</div>;
  return (
    <>
      <button className="btn wide" onClick={() => setOpen(true)}><Icon name="plus" />{button}</button>
      {open && <Modal title={title} onClose={() => setOpen(false)}>{children((text) => { setOpen(false); say(text); })}</Modal>}
    </>
  );
}

/* ---------- the day's classes ---------- */
const hhmm = () => new Date().toTimeString().slice(0, 5);
/* The time now, kept right while the page stays open. */
export function useTime() {
  const [time, setTime] = useState(hhmm);
  useEffect(() => { const t = setInterval(() => setTime(hhmm()), 20000); return () => clearInterval(t); }, []);
  return time;
}
const weekday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
const later = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);

/* The day worth showing: today until its last class is over, then the next day that has any. closed(day) says when the school is shut. */
export function nextDay({ periods, cells, today, time, closed = () => false }) {
  for (let n = 0; n < 8; n++) {
    const date = later(today, n);
    const rows = closed(date) ? [] : periods.filter((p) => !p.is_break).map((p) => ({ ...p, cell: cells.find((c) => c.day === weekday(date) && c.period === p.slot) })).filter((p) => p.cell);
    if (!rows.length || (n === 0 && time >= (rows.at(-1).ends || "14:00"))) continue;
    const name = n < 2 ? dayName(date, today).toLowerCase() : `on ${new Date(`${date}T00:00`).toLocaleDateString("en-IN", { weekday: "long" })}`;
    return { date, rows, name, now: n === 0 ? rows.find((p) => p.starts && p.starts <= time && time < p.ends)?.slot : undefined };
  }
  return null;
}

/* The classes of one day, side by side. It opens at the class going on now. */
export function DayStrip({ day, text }) {
  const strip = useRef(null);
  useEffect(() => { const card = strip.current?.querySelector(".now"); if (card) strip.current.scrollLeft = card.offsetLeft - strip.current.offsetLeft - 16; }, [day.now]);
  return (
    <div className="strip" ref={strip} role="group" aria-label={`Classes ${day.name}`} tabIndex="0">
      {day.rows.map((p) => { const { top, sub } = text(p.cell); return (
        <div key={p.slot} className={`lesson ${p.slot === day.now ? "now" : ""}`}><small>{p.slot === day.now ? "Now" : p.starts ? clock(p.starts) : `Period ${p.label}`}</small><b>{top}</b><span>{sub}</span></div>); })}
    </div>
  );
}

/* A choice of one from a few, on one line that slides sideways when it does not fit. fit shares the line out evenly instead. */
export const Pills = ({ label, items, value, onPick, fit }) => (
  <div className={`pills noprint ${fit ? "fit" : ""}`} role="group" aria-label={label}>{items.map(([key, text, extra]) => <button type="button" key={key} className={key === value ? "on" : ""} aria-pressed={key === value} onClick={() => onPick(key)}>{text}{extra}</button>)}</div>
);
