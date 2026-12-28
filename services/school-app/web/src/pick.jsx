/* Picking instead of typing. Wherever a class, a section or a subject is asked for, the person chooses from a list that scrolls.
   What the school already uses comes first, then the usual ones; "Type another" is always there for anything else. */
import { useEffect, useRef, useState } from "react";
import { useLoad, byClass } from "./lib.jsx";

export const STANDARD = ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"];
const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];
export const COMMON = ["English", "Hindi", "Maths", "Science", "Social Science", "EVS", "Computer", "Sanskrit", "General Knowledge", "Physics", "Chemistry", "Biology", "Accountancy", "Business Studies", "Economics", "Art", "Physical Education"];
const OTHER = "__other__";
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const without = (list, taken) => list.filter((x) => !taken.some((t) => same(t, x)));
const named = (c) => (/^\d/.test(c) ? `Class ${c}` : c);

/* The school's classes and subjects. Only for people who are signed in. */
export function useLists() {
  const { data } = useLoad("/lists", { gap: 10 });
  const classes = data?.classes || [];
  return { ready: Boolean(data), classes, names: [...new Set(classes.map((c) => c.cls))].sort(byClass), subjects: data?.subjects || [] };
}
/* Puts a control back to its start when the form around it is cleared after saving. */
function useReset(ref, back) {
  const latest = useRef(back);
  latest.current = back;
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return undefined;
    const reset = () => latest.current();
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [ref]);
}

/* One list to choose from. groups: [{ label, items }], where an item is a value or [value, text]. */
export function Pick({ label, quiet, name, groups, start = "", value, onPick, required, none, other = "Type another…", maxLength = 60 }) {
  const box = useRef(null);
  const [own, setOwn] = useState(start);
  const [typing, setTyping] = useState(false);
  const [round, setRound] = useState(0);
  const set = (v) => { setOwn(v); onPick?.(v); };
  useReset(box, () => { setTyping(false); set(start); setRound((n) => n + 1); });
  const lists = groups.map((g) => ({ ...g, items: g.items.map((i) => (Array.isArray(i) ? i : [i, i])) })).filter((g) => g.items.length);
  const known = lists.flatMap((g) => g.items);
  const now = value ?? own;
  const match = known.find(([v]) => same(v, now))?.[0];
  return (
    <div className="picker" ref={box}>
      <label>{!quiet && label}
        <select key={round} aria-label={quiet ? label : undefined} name={typing ? undefined : name || undefined} required={required && !typing} value={typing ? OTHER : match ?? now} onChange={(e) => { const other_ = e.target.value === OTHER; setTyping(other_); set(other_ ? "" : e.target.value); }}>
          <option value="" disabled={required}>{none ?? "Choose from the list"}</option>
          {now !== "" && !typing && match === undefined && <option value={now}>{now}</option>}
          {lists.map((g, i) => (g.label ? <optgroup key={g.label} label={g.label}>{g.items.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</optgroup> : g.items.map(([v, t]) => <option key={`${i}${v}`} value={v}>{t}</option>)))}
          {other && <option value={OTHER}>{other}</option>}
        </select></label>
      {typing && <input name={name || undefined} aria-label={`${label}: type it here`} placeholder="Type it here" autoFocus required={required} maxLength={maxLength} value={now} onChange={(e) => set(e.target.value)} />}
    </div>
  );
}

/* A class. known is given on the public page, where there is nobody signed in to look the list up for. only leaves out classes the school does not have. */
export const ClassPick = ({ known, only, label = "Class", name = "cls", ...rest }) => (
  <Pick label={label} name={name} maxLength={12} {...rest} other={only ? null : undefined}
    groups={[{ items: known.map((c) => [c, named(c)]) }, { label: known.length ? "Other classes" : undefined, items: only ? [] : without(STANDARD, known).map((c) => [c, named(c)]) }]} />
);
export function ClassField(props) { return <ClassPick known={useLists().names} {...props} />; }

/* A section of one class: the sections it has, then the usual letters. */
export function SectionField({ cls, name = "section", label = "Section", none = "No section", only, ...rest }) {
  const { classes } = useLists();
  const known = [...new Set(classes.filter((c) => c.cls === cls && c.section).map((c) => c.section))].sort();
  return <Pick label={label} name={name} none={none} maxLength={8} {...rest} other={only ? null : undefined} groups={[{ items: known }, { label: known.length ? "Other sections" : undefined, items: only ? [] : without(LETTERS, known) }]} />;
}
/* A class and its section together: the list of sections follows the class. */
export function ClassAndSection({ cls = "", section = "", required, onPick, none }) {
  const [now, setNow] = useState(cls);
  const first = (c) => (c === cls ? section : "");
  return <><ClassField start={cls} required={required} onPick={(c) => { setNow(c); onPick?.(c, first(c)); }} /><SectionField key={now} cls={now} start={first(now)} none={none} onPick={(s) => onPick?.(now, s)} /></>;
}

export function SubjectField({ label = "Subject", name = "subject", skip = [], ...rest }) {
  const { subjects } = useLists();
  const own = without(subjects, skip);
  return <Pick label={label} name={name} {...rest} groups={[{ items: own }, { label: own.length ? "Other subjects" : undefined, items: without(COMMON, [...subjects, ...skip]) }]} />;
}

/* Several classes, ticked in a list. The value is written as "5-A, 6": section A of class 5, and all of class 6.
   every is the text for "no class ticked means all of them", such as Everyone in the school. */
export function ClassesField({ label = "Classes", name = "classes", start = "", every }) {
  const { classes, names } = useLists();
  const box = useRef(null);
  const read = (text) => String(text || "").split(",").map((c) => c.trim().replace(/^class\s*/i, "")).filter(Boolean);
  const [picked, setPicked] = useState(() => read(start));
  useReset(box, () => setPicked(read(start)));
  const rows = names.flatMap((cls) => {
    const sections = classes.filter((c) => c.cls === cls).map((c) => c.section);
    const each = sections.filter(Boolean).map((s) => ({ value: `${cls}-${s}`, text: `${named(cls)}-${s}`, whole: cls }));
    // With a single section there is nothing to tell apart, so the class is one row.
    return each.length > 1 ? [{ value: cls, text: `${named(cls)}, all sections`, cover: each.map((e) => e.value) }, ...each] : [{ value: each[0]?.value || cls, text: each[0]?.text || named(cls), also: cls }];
  });
  const has = (v) => picked.some((p) => same(p, v));
  const extra = picked.filter((p) => !rows.some((r) => same(r.value, p) || (r.also && same(r.also, p)))).map((value) => ({ value, text: value }));
  const toggle = (r) => {
    const drop = [r.value, r.also, ...(r.cover || [])].filter(Boolean);
    setPicked((now) => {
      const on = now.some((p) => same(p, r.value) || (r.also && same(p, r.also)));
      return [...now.filter((p) => !drop.some((d) => same(d, p))), ...(on ? [] : [r.value])];
    });
  };
  const order = [...rows, ...extra];
  const list = order.filter((r) => has(r.value) || (r.also && has(r.also))).map((r) => r.value);
  return (
    <fieldset className="picklist" ref={box}><legend>{label}</legend>
      <input type="hidden" name={name} value={list.join(", ")} />
      <div className="scrollbox">
        {every && <label className="check"><input type="checkbox" checked={!list.length} onChange={() => setPicked([])} /><b>{every}</b></label>}
        {order.map((r) => { const covered = r.whole && has(r.whole); return (
          <label className={`check ${r.whole ? "inner" : ""}`} key={r.value}><input type="checkbox" disabled={covered} checked={Boolean(covered || has(r.value) || (r.also && has(r.also)))} onChange={() => toggle(r)} />{r.text}</label>); })}
        {!order.length && <p className="mut">Add your classes in Settings first.</p>}
      </div>
      <p className="mut">{list.length ? `Chosen: ${list.join(", ")}` : every ? "" : "None chosen yet"}</p>
    </fieldset>
  );
}

/* The subjects of an exam, each with its maximum marks. The value is written as "Maths:100, English:50". */
export function SubjectMarks({ label = "Subjects and maximum marks", name = "subjects" }) {
  const { subjects } = useLists();
  const box = useRef(null);
  const [marks, setMarks] = useState({});
  const [added, setAdded] = useState([]);
  const [typed, setTyped] = useState("");
  const [last, setLast] = useState("100");
  useReset(box, () => { setMarks({}); setAdded([]); setTyped(""); });
  const rows = [...subjects, ...without(added, subjects), ...without(COMMON, [...subjects, ...added])];
  const tick = (s) => setMarks((now) => { const { [s]: was, ...rest } = now; return was === undefined ? { ...now, [s]: last } : rest; });
  const add = () => { const s = typed.trim().replace(/[:,]/g, " "); if (!s) return; const found = rows.find((r) => same(r, s)); if (!found) setAdded([...added, s]); setMarks({ ...marks, [found || s]: last }); setTyped(""); };
  const chosen = rows.filter((s) => marks[s] !== undefined);
  return (
    <fieldset className="picklist" ref={box}><legend>{label}</legend>
      <input type="hidden" name={name} value={chosen.map((s) => `${s}:${marks[s] || 100}`).join(", ")} />
      <div className="scrollbox">
        {rows.map((s) => (
          <div className="row between markrow" key={s}><label className="check"><input type="checkbox" checked={marks[s] !== undefined} onChange={() => tick(s)} />{s}</label>
            {marks[s] !== undefined && <label className="inline">out of<input type="number" min="1" max="1000" inputMode="numeric" aria-label={`Maximum marks for ${s}`} value={marks[s]} onChange={(e) => { setMarks((now) => ({ ...now, [s]: e.target.value })); if (e.target.value) setLast(e.target.value); }} /></label>}</div>))}
      </div>
      <div className="row addone"><input aria-label="Another subject" placeholder="Another subject" maxLength="60" value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} /><button type="button" className="btn sm alt" disabled={!typed.trim()} onClick={add}>Add it</button></div>
      <p className="mut">{chosen.length ? `Chosen: ${chosen.map((s) => `${s} (${marks[s] || 100})`).join(", ")}` : "Tick each subject that has a paper"}</p>
    </fieldset>
  );
}

/* The sections of a new class, ticked by letter. */
export function SectionsField({ name = "sections", label = "Sections" }) {
  const box = useRef(null);
  const [on, setOn] = useState([]);
  useReset(box, () => setOn([]));
  return (
    <fieldset className="picklist" ref={box}><legend>{label}</legend>
      <input type="hidden" name={name} value={LETTERS.filter((l) => on.includes(l)).join(", ")} />
      <div className="row letters">{LETTERS.map((l) => <button type="button" key={l} className={`btn sm ${on.includes(l) ? "" : "alt"}`} aria-pressed={on.includes(l)} onClick={() => setOn((now) => (now.includes(l) ? now.filter((x) => x !== l) : [...now, l]))}>{l}</button>)}</div>
      <p className="mut">{on.length ? "" : "None: the class has no sections"}</p>
    </fieldset>
  );
}
