/* ERP upload: the office drops in the file from its ERP, sees what it would change, answers what the file cannot say, and saves. */
import { useRef, useState } from "react";
import { api, useLoad, useAction, Field, Loading, rs, nice, usePhone } from "./lib.jsx";
import { Icon } from "./icons.jsx";
import { readFile, checkSize, saveCsv } from "./sheet.js";

const KINDS = [
  { key: "fees", title: "Fees", icon: "Pending fees", page: "Pending fees", then: "See who still has to pay", what: "The pending amount of each student.",
    ask: "In your ERP, open the pending fees or fee defaulter report and download it as Excel or CSV.",
    sample: [["Admission No", "Student Name", "Class", "Section", "Pending Amount", "Due Date"], ["1001", "Asha Verma", "5", "A", "12500", "10/01/2027"], ["1002", "Rohan Iyer", "5", "A", "0", ""], ["1003", "Meera Das", "6", "B", "4200", "10/01/2027"]] },
  { key: "attendance", title: "Attendance", icon: "Attendance", page: "Attendance", then: "Open Attendance", what: "A day's list, or the register of a whole month.",
    ask: "In your ERP, open the daily attendance list or the monthly register and download it as Excel or CSV.",
    sample: [["Date", "Admission No", "Student Name", "Class", "Section", "Status"], ["04/01/2027", "1001", "Asha Verma", "5", "A", "P"], ["04/01/2027", "1002", "Rohan Iyer", "5", "A", "A"], ["04/01/2027", "1003", "Meera Das", "6", "B", "P"]] },
  { key: "marks", title: "Marks", icon: "Exams", page: "Exams", then: "Open Exams", what: "The marks of an exam, for one class or many.",
    ask: "In your ERP, open the marks list of the exam and download it as Excel or CSV.",
    sample: [["Admission No", "Student Name", "Class", "Section", "Maths (80)", "English (80)", "Science (80)"], ["1001", "Asha Verma", "5", "A", "64", "71", "58"], ["1002", "Rohan Iyer", "5", "A", "52", "AB", "49"]] },
];
const MEANINGS = [["present", "Present"], ["absent", "Absent"], ["late", "Late"], ["excused", "On leave"], ["skip", "Leave out"]];
const TYPES = [["", "Not said"], ["unit", "Unit test"], ["half", "Half-yearly"], ["annual", "Annual"], ["other", "Other (not counted)"]];
/* A date being typed by hand passes through years such as 0002. Only a finished one is used. */
const whole = (v) => /^20[1-9]\d-/.test(v);
const count = (n, word, many = `${word}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? word : many}`;
const when = (at) => new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const andMore = (names, total) => names.join(", ") + (total > names.length ? ` and ${total - names.length} more` : "");

const Choice = ({ options, value, onPick, label }) => (
  <div className="seg wrapseg" role="group" aria-label={label}>{options.map(([k, text]) => <button key={k} type="button" className={value === k ? "on" : ""} aria-pressed={value === k} onClick={() => onPick(k)}>{text}</button>)}</div>
);

/* Which column holds what. Open by itself when the file left it in doubt. */
function Columns({ r, need, picked, set }) {
  const name = (i) => r.headings.find((h) => h.i === i)?.h;
  const used = Object.keys(r.fields).filter((k) => k in r.columns && !(k === "max" && !("subject" in r.columns)));
  return (
    <details className="erpcols" open={need.length > 0 || undefined}>
      <summary><b>Columns we used</b> <span className="mut">{used.map((k) => `${r.fields[k]}: ${name(r.columns[k])}`).join(" · ")}</span></summary>
      <p className="mut">If one of these is wrong, choose the right column.</p>
      <div className="form">{Object.entries(r.fields).map(([k, label]) => (
        <label key={k} className={need.includes(k) ? "need" : ""}>{label}<select value={picked?.[k] ?? r.columns[k] ?? -1} onChange={(e) => set({ [k]: Number(e.target.value) })}>
          <option value={-1}>Not in this file</option>{r.headings.map((h) => <option key={h.i} value={h.i}>{h.h}</option>)}</select></label>))}</div>
    </details>
  );
}

function ExamPick({ r, a, set }) {
  const list = r.exams || [];
  const same = (e, v) => v && e.name.toLowerCase() === v.name.toLowerCase() && e.date === v.date;
  const at = list.findIndex((e) => same(e, a.value));
  const [making, setMaking] = useState(at < 0);
  const [form, setForm] = useState({ name: a.value.name || "", date: a.value.date || "", kind: a.value.kind || "" });
  const put = (more) => { const next = { ...form, ...more }; setForm(next); return next; };
  const use = (next) => { if (next.name.trim() && whole(next.date)) set(next); };
  return (
    <div className="erpask">
      <b>Which exam are these marks for?</b>
      <div className="form">
        <label>Exam<select value={making ? "new" : String(at < 0 ? "" : at)} onChange={(e) => {
          if (e.target.value === "new") { setMaking(true); return; }
          setMaking(false);
          if (e.target.value !== "") { const { name, date, kind } = list[Number(e.target.value)]; setForm({ name, date, kind }); set({ name, date, kind }); }
        }}><option value="" disabled>Choose</option><option value="new">A new exam</option>{list.map((e, i) => <option key={i} value={i}>{e.name}, {nice(e.date)}</option>)}</select></label>
        {making && <>
          <label>Name<input value={form.name} maxLength="80" placeholder="Half yearly" onChange={(e) => put({ name: e.target.value })} onBlur={() => use(form)} /></label>
          <label>Date<input type="date" value={form.date} onChange={(e) => use(put({ date: e.target.value }))} /></label>
          <Field label="Type" name="kind" options={TYPES} value={form.kind} onChange={(e) => use(put({ kind: e.target.value }))} />
        </>}
      </div>
      {!making && at < 0 && <p className="mut">Choose the exam, or add it as a new one.</p>}
    </div>
  );
}

/* What the file cannot say by itself. */
function Questions({ r, options, set }) {
  const said = (key) => (r.ask || []).find((a) => a.key === key);
  const [counted, missing, month, date, codes, fileExam, exam] = ["counted", "missing", "month", "date", "codes", "fileExam", "exam"].map(said);
  return <>
    {fileExam && <div className="erpask"><b>This file has more than one exam. Which one do you want to bring in now?</b>
      <label><select aria-label="Exam in the file" value={options.fileExam || fileExam.value} onChange={(e) => set({ fileExam: e.target.value, exam: undefined })}><option value="" disabled>Choose</option>{fileExam.options.map((o) => <option key={o}>{o}</option>)}</select></label></div>}
    {exam && <ExamPick key={options.fileExam || ""} r={r} a={exam} set={(e) => set({ exam: e })} />}
    {month && <div className="erpask"><b>Which month is this register for?</b>{!month.sure && <p className="mut">The file does not say. Choose it before you go on.</p>}
      <div className="row"><input type="month" key={month.value} aria-label="Month" defaultValue={month.value} max={month.max} onChange={(e) => whole(e.target.value) && set({ month: e.target.value })} />
        {!month.sure && <button type="button" className="btn alt" onClick={() => set({ month: month.value })}>Yes, this month</button>}</div></div>}
    {date && <div className="erpask"><b>Which day is this attendance for?</b>{!date.sure && <p className="mut">The file does not say. Choose it before you go on.</p>}
      <div className="row"><input type="date" key={date.value} aria-label="Day" defaultValue={date.value} max={date.max} onChange={(e) => whole(e.target.value) && set({ date: e.target.value })} />
        {!date.sure && <button type="button" className="btn alt" onClick={() => set({ date: date.value })}>Yes, this day</button>}</div></div>}
    {r.codes?.length > 0 && <div className="erpask"><b>{codes ? "What does each of these mean in your school?" : "How we read your file"}</b>
      <p className="mut">Choose Leave out for holidays and for days that were not marked.</p>
      <div className="erpcodes">{r.codes.map((c) => <label key={c.code} className={c.means ? "" : "need"}><span><b>{c.code}</b> <span className="mut">{count(c.n, "time")}</span></span>
        <select value={options.codes?.[c.code] ?? c.means} onChange={(e) => set({ codes: { ...options.codes, [c.code]: e.target.value } })}>{!c.means && <option value="">Choose</option>}{MEANINGS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>)}</div></div>}
    {counted && <div className="erpask"><b>Does this file already count the money you took in School247?</b>
      <p>{count(counted.count, "student")} paid {rs(counted.amount)} here since the last upload: {andMore(counted.names, counted.count)}.</p>
      <Choice label="Is that money in the file" value={options.counted || ""} onPick={(k) => set({ counted: k })} options={[["yes", "Yes, the ERP has it"], ["no", "No, take it off the pending amount"]]} />
      <p className="mut">If you are not sure, look up one of these students in your ERP first. This keeps parents who paid from being asked again.</p></div>}
    {missing && <div className="erpask"><b>Some students with pending fees are not in this file. What should happen to them?</b>
      <p>{count(missing.count, "student")}, {rs(missing.amount)} pending: {andMore(missing.names, missing.count)}.</p>
      <Choice label="Students not in the file" value={options.missing || ""} onPick={(k) => set({ missing: k })} options={[
        ["paid", "They have paid, set to ₹0"], ...(missing.classes ? [["classes", `Only those in this file's classes (${missing.inClasses}), set to ₹0`]] : []), ["leave", "Leave them as they are"]]} />
      <p className="mut">Choose “They have paid” only if the file lists every student who still owes money.</p></div>}
    {r.usesDueDate && r.count > 0 && <div className="erpask"><label className="short">Due date for new amounts<input type="date" defaultValue={options.due_date || new Date().toLocaleDateString("en-CA")} onChange={(e) => whole(e.target.value) && set({ due_date: e.target.value })} /></label>
      <p className="mut">The file has no due date. A student who already owes money keeps the old date.</p></div>}
    {r.usesSaved && <div className="erpask"><b>{count(r.differ, "mark is", "marks are")} different in School247. Which one is right?</b>
      <Choice label="Marks that differ" value={options.saved || "file"} onPick={(k) => set({ saved: k })} options={[["file", "Use the file"], ["keep", "Keep what is in School247"]]} /></div>}
  </>;
}

/* The subjects found, each with a name and what it is out of. */
function Subjects({ list, given, set }) {
  const put = (key, more) => set({ subjects: { ...given, [key]: { ...given?.[key], ...more } } });
  return (
    <div className="erpask"><b>Subjects in this file</b>
      <div className="wrap"><table className="cards"><tbody><tr><th>Use</th><th>In the file</th><th>Subject</th><th>Out of</th><th>Marks</th></tr>
        {list.map((s) => <tr key={s.key} className={s.use ? "" : "off"}>
          <td data-label="Use"><input type="checkbox" aria-label={`Use ${s.heading}`} checked={given?.[s.key]?.use ?? s.use} onChange={(e) => put(s.key, { use: e.target.checked })} /></td>
          <td data-label="In the file">{s.heading}</td>
          <td data-label="Subject"><input key={s.name} aria-label={`Subject for ${s.heading}`} className={s.name ? "" : "need"} defaultValue={s.name} maxLength="60" disabled={!s.use} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== s.name && put(s.key, { name: e.target.value.trim() })} /></td>
          <td data-label="Out of"><input key={s.max} aria-label={`${s.heading} is out of`} className="short" type="number" min="1" max="1000" defaultValue={s.max} disabled={!s.use} onBlur={(e) => Number(e.target.value) > 0 && Number(e.target.value) !== s.max && put(s.key, { max: Number(e.target.value) })} /></td>
          <td data-label="Marks">{s.n}</td></tr>)}
      </tbody></table></div>
    </div>
  );
}

function Preview({ r, me, kind }) {
  const t = r.table;
  const show = (v, i) => (t.money?.includes(i) ? rs(v) : t.days?.includes(i) ? nice(v) : v);
  const minus = (n) => (n > 0 ? `+${rs(n)}` : n < 0 ? `−${rs(-n)}` : rs(0));
  return <>
    <div className="card figures">{r.figures.map((f) => <div className="figure" key={f.label}><span className="mut">{f.label}</span><b className="num">{f.value ?? rs(f.money)}</b>
      {f.value !== undefined && f.money !== undefined && <span className="mut">{minus(f.money)}</span>}{f.note && <span className="mut">{f.note}</span>}</div>)}</div>
    {r.notes.map((n) => <p key={n} className="erpnote"><Icon name="ring" />{n}</p>)}
    {kind === "attendance" && r.absentToday > 0 && <p className="erpnote"><Icon name="ring" />{count(r.absentToday, "child is", "children are")} absent today. {r.tells ? "The absent rule is on, so their parents are messaged when you save." : "Their parents see it in the parent app. The absent rule is off, so no message goes out."}</p>}
    {kind === "fees" && r.overdue > 0 && <p className="erpnote"><Icon name="ring" />{count(r.overdue, "student")} will be past the due date. {me.can.message ? "If the fee reminder rule is on, their parents are reminded by it." : ""}</p>}
    {t.rows.length > 0 && <div className="card"><h3>What will change</h3><div className="wrap"><table className="cards"><tbody>
      <tr>{t.head.map((h) => <th key={h}>{h}</th>)}</tr>
      {t.rows.slice(0, 15).map((row, n) => <tr key={n}>{row.map((v, i) => <td key={i} data-label={i ? t.head[i] : undefined}>{i ? show(v, i) : <b>{v}</b>}</td>)}</tr>)}
    </tbody></table></div>{t.rows.length > 15 && <p className="mut">Showing the first 15{kind === "fees" ? ", largest changes first" : ""}.</p>}</div>}
  </>;
}

const LeftOut = ({ r }) => r.left > 0 && (
  <details className="card erpleft"><summary><b>{count(r.left, "line was", "lines were")} left out</b> <span className="mut">Everything else can still be saved.</span></summary>
    <div className="wrap"><table className="cards"><tbody><tr><th>Row in the file</th><th>Who</th><th>Why</th></tr>
      {r.skipped.map((s, i) => <tr key={i}><td data-label="Row">{s.row ?? "–"}</td><td data-label="Who">{s.who}</td><td data-label="Why">{s.why}</td></tr>)}</tbody></table></div>
    {r.left > r.skipped.length && <p className="mut">Showing {r.skipped.length} of {r.left}.</p>}
  </details>
);

function Upload({ kind, me, go, onDone }) {
  const { run, busy, notice } = useAction();
  const [file, setFile] = useState(null); // { name, sheets, at }
  const [options, setOptions] = useState({});
  const [r, setR] = useState(null);
  const [saved, setSaved] = useState("");
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");
  const [over, setOver] = useState(false);
  const turn = useRef(0);
  const phone = usePhone();

  const check = async (f, opt) => {
    const mine = ++turn.current; // a slower answer to an earlier choice must not replace a newer one
    setOptions(opt); setProblem(""); setChecking(true);
    try {
      const answer = await api("/erp/check", { method: "POST", body: { kind: kind.key, table: f.sheets[f.at].table, options: opt } });
      if (mine === turn.current) setR(answer);
    } catch (e) { if (mine === turn.current) { setProblem(e.message); if (!f.keep) setR(null); } } finally { if (mine === turn.current) setChecking(false); }
  };
  const set = (more) => check({ ...file, keep: true }, { ...options, ...more });
  const open = (chosen) => chosen && run(async () => {
    setFile(null); setR(null); setSaved(""); setProblem("");
    const sheets = await readFile(chosen);
    // The largest sheet is the list; a cover sheet comes first in many files.
    const at = sheets.reduce((a, s, i) => (s.table.length > sheets[a].table.length ? i : a), 0);
    checkSize(sheets[at].table);
    const f = { name: chosen.name, sheets, at };
    setFile(f);
    await check(f, {});
  });
  const sheet = (at) => { try { checkSize(file.sheets[at].table); const f = { ...file, at }; setFile(f); check(f, {}); } catch (e) { setProblem(e.message); } };
  const need = (r?.ask || []).find((a) => a.key === "columns")?.fields || [];
  const waiting = (r?.ask || []).some((a) => !a.sure);

  if (saved) return (
    <div className="card erpsaved" role="status"><Icon name="check" /><div><b>{saved}</b><p className="mut">The next time you download this report from your ERP, upload it here the same way.</p>
      <div className="row"><button className="btn" onClick={() => go(kind.page)}>{kind.then}</button><button className="btn alt" onClick={() => { setSaved(""); setFile(null); setR(null); }}>Upload another file</button></div></div></div>
  );
  return <>
    <div className="card erpup">
      <p>{kind.ask}</p>
      <label className={`drop ${over ? "on" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy) open(e.dataTransfer.files[0]); }}>
        <input type="file" className="hide" accept=".xlsx,.xls,.csv,.tsv,.txt,.htm,.html" disabled={busy} onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; open(f); }} />
        <Icon name="Reports" /><span><b>{file ? file.name : phone ? "Choose the file" : "Drop the file here, or click to choose it"}</b><small>{file ? "Choose another file" : "Excel or CSV. Nothing is saved until you have seen it and pressed Save."}</small></span>
      </label>
      {!file && <p className="mut">Your ERP's own headings are fine. <button type="button" className="more" onClick={() => saveCsv(`school247-${kind.key}-example.csv`, kind.sample)}>Download an example</button></p>}
      {file?.sheets.length > 1 && <label className="short">Sheet<select value={file.at} onChange={(e) => sheet(Number(e.target.value))}>{file.sheets.map((s, i) => <option key={i} value={i}>{s.name || `Sheet ${i + 1}`} ({count(s.table.length, "row")})</option>)}</select></label>}
      {notice}
      {problem && <p className="err" role="alert">{problem}</p>}
    </div>
    {r && <div className={checking ? "erpwait" : ""} aria-busy={checking}>
      <div className="card erpask-all">
        <p><b>{count(r.rows, "row")} read.</b> {need.length ? `We could not tell which column is ${need.map((k) => r.fields[k].toLowerCase()).join(" and ")}. Choose it below.` : ""}</p>
        {r.unsure.includes("pending") && !options.columns?.pending && <p className="erpnote"><Icon name="ring" />More than one column looks like a pending amount. We used “{r.headings.find((h) => h.i === r.columns.pending)?.h}”. If that is wrong, change it below.</p>}
        <Columns key={need.join()} r={r} need={need} picked={options.columns} set={(c) => set({ columns: { ...options.columns, ...c } })} />
        <Questions r={r} options={options} set={set} />
        {r.subjects && <Subjects list={r.subjects} given={options.subjects} set={set} />}
      </div>
      {r.figures && <Preview r={r} me={me} kind={kind.key} />}
      {!r.figures && r.notes?.map((n) => <p key={n} className="erpnote"><Icon name="ring" />{n}</p>)}
      <LeftOut r={r} />
      {r.figures && <div className="card row between"><span className="mut">{waiting ? "Answer the questions above to go on." : r.blocked ? "Correct the subjects above to go on." : r.count ? "Check the figures, then save." : "Everything in this file is already in School247."}</span>
        <button className="btn" disabled={busy || checking || !r.ready} onClick={() => run(async () => {
          const done = await api("/erp/save", { method: "POST", body: { kind: kind.key, table: file.sheets[file.at].table, options, file: file.name } });
          setSaved(done.said); scrollTo({ top: 0, behavior: "smooth" }); await onDone();
        })}>{r.count ? r.button : "Nothing to save"}</button></div>}
    </div>}
    {checking && !r && <Loading />}
  </>;
}

export function ErpUpload({ me, go, sub }) {
  const { data, error, reload } = useLoad("/erp");
  const kinds = KINDS.filter((k) => k.key !== "fees" || me.can.fees);
  const kind = kinds.find((k) => k.key === sub);
  if (!data) return <><h2>ERP upload</h2><Loading error={error} /></>;
  return (
    <>
      <h2>ERP upload</h2>
      <div className="grid tiles erpkinds">{kinds.map((k) => (
        <button key={k.key} className={`card tile ${k === kind ? "on" : ""}`} aria-pressed={k === kind} onClick={() => go("ERP upload", k.key)}>
          <span className="row"><Icon name={k.icon} /><b>{k.title}</b></span><span className="mut">{k.what}</span>
          <small>{data.last[k.key] ? `Last upload: ${when(data.last[k.key])}` : "Not uploaded yet"}</small></button>))}</div>
      {kind ? <Upload key={kind.key} kind={kind} me={me} go={go} onDone={reload} />
        : <p className="mut">Keep your ERP. Choose what you want to bring in. Students are matched by admission number, or by name and class.</p>}
      {data.uploads.length > 0 && <div className="card"><h3>Past uploads</h3><div className="wrap"><table className="cards"><tbody><tr><th>When</th><th>What</th><th>Result</th><th>File</th><th>By</th></tr>
        {data.uploads.map((u) => <tr key={u.id}><td data-label="When">{when(u.at)}</td><td data-label="What">{KINDS.find((k) => k.key === u.kind)?.title}</td><td data-label="Result">{u.said}</td><td data-label="File" className="detail">{u.file}</td><td data-label="By">{u.who}</td></tr>)}</tbody></table></div></div>}
      <p className="mut">New students first? <button type="button" className="more tap" onClick={() => go("Students", "import")}>Import the student list</button></p>
    </>
  );
}
