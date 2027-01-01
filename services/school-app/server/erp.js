/*
 * Bringing fees, attendance and marks in from the Excel file of the school's ERP, as often as the school likes.
 * Every upload works in two steps. "Check" changes nothing: it says what the file means, what would change, who was left
 * out and why, and asks whatever it cannot know. "Save" reads the same file again and writes it in one go, or not at all.
 * Sending the same file twice changes nothing the second time.
 */
import { ApiError, bad, text, whole, oneOf, date, today } from "./util.js";
import { can, audit } from "./access.js";
import { lockSchool } from "./charging.js";
import { settle } from "./ledger.js";
import { notify } from "./notify.js";
import { isMonth } from "./attendance.js";
import { KINDS } from "./final.js";
import { openSheet, studentFinder, amountOf, dateOf, dateIn, monthIn, dayHeading, plain } from "./sheet.js";

export const UPLOADS = ["fees", "attendance", "marks"];
const MAX_AMOUNT = 10_000_000;

const one = async (q, sql, params) => (await q(sql, params))[0];
const group = (rows, key = "student_id") => { const m = new Map(); for (const r of rows) { const list = m.get(r[key]); if (list) list.push(r); else m.set(r[key], [r]); } return m; };
const place = (s) => s.cls + (s.section ? `-${s.section}` : "");
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
const byPlace = (a, b) => place(a).localeCompare(place(b), undefined, { numeric: true }) || a.name.localeCompare(b.name);
const nice = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const allStudents = (q, school) => q("SELECT id, name, cls, section, parent, phone, admission_no, enrolment_no, active FROM students WHERE school_id=$1 ORDER BY id", [school]);

/* The rows that are about a student, each with that student; and the rows that had to be left out, with the reason. */
function matchRows(sheet, students, { left = false } = {}) {
  const find = studentFinder(students);
  const rows = [];
  const skipped = [];
  const doubt = new Set();
  for (const r of sheet.body) {
    if (!r.cell("name") && !r.cell("admission_no")) continue;
    const hit = find(r);
    if (hit.student && !hit.student.active && !left) skipped.push({ row: r.no, who: hit.label, why: "Has left the school." });
    else if (hit.student) rows.push({ ...r, student: hit.student });
    else { skipped.push({ row: r.no, who: hit.label, why: hit.why }); for (const id of hit.maybe) doubt.add(id); }
  }
  return { rows, skipped, doubt };
}

/* ---------- fees ----------
 * The ERP stays the place where fees are kept, so the pending amount in the file is the truth for each child.
 * Here it is one line on the child's account ("School fees, as on 31 Dec 2026"). Anything the school adds in School247 itself,
 * such as a store order or a lost book, stays on top of it. erp_fees remembers what the file said last time and how much the child
 * had paid here by then, so money taken here since is noticed, and a parent who has paid is not asked for it again.
 */
const OWN = /^(charge|transport|store)\|/; // added here one at a time, and unknown to the ERP

async function planFees(q, user, sheet, opt) {
  const school = user.school_id;
  const has = (k) => k in sheet.columns;
  if (!has("pending") && !(has("total") && has("paid"))) return { ask: [{ key: "columns", fields: ["pending"] }] };
  const students = await allStudents(q, school);
  const { rows, skipped, doubt } = matchRows(sheet, students, { left: true });
  const notes = [];

  const file = new Map(); // student id -> what the file says
  let several = 0, advance = 0;
  for (const r of rows) {
    const amount = has("pending") ? amountOf(r.cell("pending")) : amountOf(r.cell("total")) - amountOf(r.cell("paid"));
    const due = r.cell("due_date") ? dateOf(r.cell("due_date")) : "";
    const s = r.student;
    if (Number.isNaN(amount) || Math.abs(amount) > MAX_AMOUNT) { skipped.push({ row: r.no, who: `${s.name}, ${place(s)}`, why: `"${has("pending") ? r.cell("pending") : `${r.cell("total")} less ${r.cell("paid")}`}" is not an amount.` }); doubt.add(s.id); continue; }
    if (r.cell("due_date") && !due) { skipped.push({ row: r.no, who: `${s.name}, ${place(s)}`, why: `"${r.cell("due_date")}" is not a date.` }); doubt.add(s.id); continue; }
    const before = file.get(s.id);
    if (before) several++;
    // One child can have a line for each fee or month: the lines are added together, and the earliest unpaid one gives the date.
    const next = before || { student: s, pending: 0, due: "" };
    next.pending += amount;
    if (amount > 0 && due && (!next.due || due < next.due)) next.due = due;
    file.set(s.id, next);
  }
  // A child with one line that cannot be read is left alone: a part of the amount would be wrong.
  for (const id of doubt) file.delete(id);
  for (const f of file.values()) if (f.pending < 0) { f.pending = 0; advance++; }
  if (several) notes.push(`${plural(several, "row")} belonged to a child who already had one. Each child's rows are added together.`);
  if (advance) notes.push(`${plural(advance, "child has", "children have")} paid in advance. Nothing is shown as pending for them.`);

  const dues = group(await q("SELECT * FROM dues WHERE school_id=$1", [school]));
  const payments = group(await q("SELECT * FROM payments WHERE school_id=$1 AND cancelled_reason IS NULL", [school]));
  const known = new Map((await q("SELECT * FROM erp_fees WHERE school_id=$1", [school])).map((r) => [r.student_id, r]));

  /* What the child owes now, split into what the ERP knows of and the rest. since is money taken or let off here after the last file. */
  const state = (s) => {
    const mine = dues.get(s.id) || [];
    const a = settle(mine, payments.get(s.id) || []);
    const line = a.lines.find((l) => l.key === "opening");
    const others = a.lines.filter((l) => l.key !== "opening");
    const before = known.get(s.id) || (line ? { pending: line.net + line.waived, paid: a.paid - (line.net - line.open), waived: 0 } : null);
    const moved_ = before ? a.paid - before.paid + ((line?.waived || 0) - before.waived) : 0; // below zero when a receipt was cancelled
    const since = Math.max(0, moved_);
    const share = before ? Math.min(a.balance, Math.max(0, before.pending - moved_)) : 0;
    return { a, line, before, since, share, rest: a.balance - share, others, classFees: sum(others.filter((l) => l.plan_id || !OWN.test(l.key)), (l) => l.open) };
  };

  const twice = [];
  const list = [];
  for (const f of file.values()) {
    const now = state(f.student);
    // The same school fee charged here and in the ERP would be asked for twice.
    if (now.classFees > 0) { twice.push(f.student); continue; }
    list.push({ ...f, now });
  }
  if (twice.length) {
    for (const s of twice) skipped.push({ row: null, who: `${s.name}, ${place(s)}`, why: "Class fees are already charged in School247 and unpaid. The same fee would be counted twice." });
    notes.push(`${plural(twice.length, "student")} left out because School247 is charging their class fees too. Keep class fees in one place: either here in Fee structure, or in your ERP.`);
  }

  const ask = [];
  // Asked only where the file does not settle it by itself: an amount equal to what is pending here already counts the money.
  const taken = list.filter((f) => f.now.since > 0 && f.pending > 0 && f.pending !== f.now.share);
  if (taken.length) {
    ask.push({ key: "counted", sure: ["yes", "no"].includes(opt.counted), count: taken.length, amount: sum(taken, (f) => f.now.since), names: taken.slice(0, 5).map((f) => f.student.name) });
  }
  const inFile = new Set(list.map((f) => place(f.student)));
  const gone = students.filter((s) => !file.has(s.id) && !doubt.has(s.id)).map((s) => ({ student: s, now: state(s) })).filter((x) => x.now.share > 0);
  const goneHere = gone.filter((x) => inFile.has(place(x.student)));
  if (gone.length) {
    ask.push({ key: "missing", sure: ["paid", "classes", "leave"].includes(opt.missing), count: gone.length, amount: sum(gone, (x) => x.now.share), names: gone.slice(0, 5).map((x) => `${x.student.name} (${place(x.student)})`),
      ...(goneHere.length && goneHere.length < gone.length ? { classes: [...inFile].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), inClasses: goneHere.length } : {}) });
  }
  const cleared = opt.missing === "paid" ? gone : opt.missing === "classes" ? goneHere : [];

  const on = today();
  const fallback = opt.due_date ? date(opt.due_date, "Due date") : on;
  const changes = [];
  const settleAt = (student, now, pending, due, known_) => {
    const uncounted = known_ ? 0 : now.since;
    const want = Math.max(0, pending - uncounted); // what is really still to pay to the ERP's account
    const total = want + now.rest;
    // The line is as large as it must be for the child's balance to come to exactly this, whatever has been paid here.
    const net = Math.max(0, total + now.a.paid - sum(now.others, (l) => l.net));
    const line = now.line;
    const date_ = due || (line && now.share > 0 ? line.due_date : pending > 0 ? fallback : line?.due_date || on);
    changes.push({ student, from: now.a.balance, to: total, pending, amount: net + (line ? line.discount + line.waived : 0), due: date_, waived: line?.waived || 0,
      // Money the file does not count yet is looked for again next time.
      paid: uncounted ? now.before.paid : now.a.paid, seenWaived: uncounted ? now.before.waived : line?.waived || 0,
      same: Boolean(line) && total === now.a.balance && date_ === line.due_date });
  };
  for (const f of list) settleAt(f.student, f.now, f.pending, f.due, !taken.includes(f) || opt.counted === "yes");
  for (const x of cleared) settleAt(x.student, x.now, 0, "", true);

  const moved = changes.filter((c) => !c.same);
  const up = moved.filter((c) => c.to > c.from), down = moved.filter((c) => c.to < c.from);
  const overdue = changes.filter((c) => c.to > 0 && c.due < on);
  // The whole school, as on the Fees pages: children the file says nothing about still owe what they owe.
  const settled = new Set(changes.map((c) => c.student.id));
  const total = sum(changes, (c) => c.to) + sum(students.filter((s) => !settled.has(s.id)), (s) => state(s).a.balance);
  return {
    ask, skipped, notes,
    usesDueDate: !has("due_date"),
    count: moved.length,
    button: `Update fees of ${plural(moved.length, "student")}`,
    figures: [
      { label: "In the file", value: plural(list.length, "student") },
      { label: "Pending goes down", value: plural(down.length, "student"), money: sum(down, (c) => c.to - c.from) },
      { label: "Pending goes up", value: plural(up.length, "student"), money: sum(up, (c) => c.to - c.from) },
      { label: "Total pending after this", money: total },
    ],
    overdue: overdue.length,
    table: { head: ["Student", "Class", "Pending now", "After this", "Due"], money: [2, 3], days: [4],
      rows: [...moved].sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from) || byPlace(a.student, b.student)).slice(0, 100).map((c) => [c.student.name, place(c.student), c.from, c.to, c.to > 0 ? c.due : ""]) },
    async write(file_) {
      const rows_ = changes; // also those that did not move: the date the ERP last confirmed them is worth keeping
      await q(`INSERT INTO dues (school_id, student_id, key, title, amount, due_date)
        SELECT $1, x.id, 'opening', $2, x.amount, x.due FROM unnest($3::int[], $4::int[], $5::text[]) AS x(id, amount, due)
        ON CONFLICT (student_id, key) DO UPDATE SET title=excluded.title, amount=excluded.amount, due_date=excluded.due_date`,
      [school, `School fees, as on ${nice(on)}`, rows_.map((c) => c.student.id), rows_.map((c) => c.amount), rows_.map((c) => c.due)]);
      await q(`INSERT INTO erp_fees (school_id, student_id, pending, paid, waived)
        SELECT $1, x.id, x.pending, x.paid, x.waived FROM unnest($2::int[], $3::int[], $4::int[], $5::int[]) AS x(id, pending, paid, waived)
        ON CONFLICT (student_id) DO UPDATE SET pending=excluded.pending, paid=excluded.paid, waived=excluded.waived, at=now()`,
      [school, rows_.map((c) => c.student.id), rows_.map((c) => c.pending), rows_.map((c) => c.paid), rows_.map((c) => c.seenWaived)]);
      await audit(q, user, "erp.fees", "import", null, { file: file_, students: changes.length, changed: moved.length, before: sum(changes, (c) => c.from), after: sum(changes, (c) => c.to),
        most: moved.slice(0, 25).map((c) => [c.student.id, c.from, c.to]) });
      const same = changes.length - moved.length;
      return { said: `Fees of ${plural(moved.length, "student")} updated.${same ? ` ${plural(same, "was", "were")} already the same.` : ""}`, changed: moved.length };
    },
  };
}

/* ---------- attendance ---------- */

const CODES = {
  present: ["P", "PR", "PRESENT", "PP", "1", "Y", "YES", "✓", "✔", "√", "TRUE", "HD", "HALF DAY", "HALFDAY", "1/2", "0.5", "P/2"],
  absent: ["A", "AB", "ABS", "ABSENT", "AA", "0", "N", "NO", "✗", "✘", "FALSE"],
  late: ["LATE", "LT", "LC"],
  excused: ["LEAVE", "LV", "ON LEAVE", "ML", "SL", "CL", "EL", "OL", "M/L", "MEDICAL", "MEDICAL LEAVE", "EXCUSED", "E"],
  skip: ["H", "HOL", "HOLIDAY", "PH", "GH", "WO", "W/O", "WEEK OFF", "WEEKLY OFF", "S", "SUN", "SUNDAY", "-", "--", "–", "NA", "N/A", "NM", "NOT MARKED", "VACATION"],
};
const GUESS = new Map(Object.entries(CODES).flatMap(([status, codes]) => codes.map((c) => [c, status])));
const HALF = new Set(["HD", "HALF DAY", "HALFDAY", "1/2", "0.5", "P/2"]);
const MEANINGS = ["present", "absent", "late", "excused", "skip"];

async function planAttendance(q, user, sheet, opt) {
  const school = user.school_id;
  const on = today();
  const ask = [];
  const notes = [];
  const has = (k) => k in sheet.columns;
  // A register has a column for each day; a list has a row for each child and day.
  const used = new Set(Object.values(sheet.columns));
  const days = sheet.headings.map((h, i) => ({ i, ...(used.has(i) ? {} : dayHeading(h)) })).filter((d) => d.date || d.day);
  const register = days.length >= 5 || (!has("status") && days.some((d) => d.date || d.month));
  if (!register && !has("status")) {
    if (sheet.headings.some((h) => /(present|absent|working|total) ?(days?)?|days? (present|absent)|percent|%/i.test(h))) {
      throw bad("This file has only totals, such as days present. School247 needs each day. In your ERP, choose the daily attendance list or the monthly register, and upload that.");
    }
    return { ask: [{ key: "columns", fields: ["status"] }] };
  }

  let month = "";
  if (register && days.some((d) => !d.date)) {
    const guess = monthIn(sheet.above) || (dateIn(sheet.above) || "").slice(0, 7);
    month = isMonth(opt.month) ? opt.month : guess;
    const written = [...new Set(days.filter((d) => d.month).map((d) => d.month))];
    if (!month && written.length) { // "01-Dec" with no year: the latest December that has begun
      const m = String(written.at(-1)).padStart(2, "0");
      month = `${Number(on.slice(0, 4)) - (`${on.slice(0, 4)}-${m}` > on.slice(0, 7) ? 1 : 0)}-${m}`;
    }
    ask.push({ key: "month", value: month || on.slice(0, 7), sure: Boolean(month), max: on.slice(0, 7) });
    if (!month) return { ask };
  }
  let day = "";
  if (!register && !has("date")) {
    day = opt.date ? date(opt.date, "Date") : dateIn(sheet.above);
    ask.push({ key: "date", value: day || on, sure: Boolean(day), max: on });
    if (!day) return { ask };
  }
  const dayOf = (d) => {
    if (d.date) return d.date;
    const [y, m] = month.split("-").map(Number);
    const own = d.month || m;
    return dateOf(`${own - m > 6 ? y - 1 : m - own > 6 ? y + 1 : y}-${own}-${d.day}`); // 26 Dec to 25 Jan crosses the year; "" for 30 Feb
  };

  const students = await allStudents(q, school);
  const { rows, skipped } = matchRows(sheet, students);
  const raw = []; // { student, date, code, no }
  let future = 0;
  const take = (r, on_, value) => {
    const code = value.toUpperCase().replace(/\s+/g, " ").replace(/\.$/, "");
    if (!code) return;
    if (!on_ || on_ < "2015-01-01") { skipped.push({ row: r.no, who: `${r.student.name}, ${place(r.student)}`, why: "The date on this row could not be read." }); return; }
    if (on_ > on) { if (GUESS.get(code) !== "skip") future++; return; }
    raw.push({ student: r.student, date: on_, code, no: r.no });
  };
  const dated = days.map((d) => ({ i: d.i, date: register ? dayOf(d) : "" }));
  for (const r of rows) {
    if (register) { for (const d of dated) if (r.row[d.i]) take(r, d.date, r.row[d.i]); }
    else take(r, has("date") ? dateOf(r.cell("date")) : day, r.cell("status"));
  }
  if (future) notes.push(`${plural(future, "mark is", "marks are")} for a day that has not come yet, and will not be saved.`);

  // What each mark in the file means. Whatever could mean two things, such as L, is asked.
  const tally = new Map();
  for (const m of raw) tally.set(m.code, (tally.get(m.code) || 0) + 1);
  const given = opt.codes && typeof opt.codes === "object" ? opt.codes : {};
  const codes = [...tally].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([code, n]) => ({ code, n, means: MEANINGS.includes(given[code]) ? given[code] : GUESS.get(code) || "" }));
  if (tally.size > 40) throw bad("The attendance columns hold many different words, not marks such as P and A. Check that this is the right file and the right columns.");
  const means = new Map(codes.map((c) => [c.code, c.means]));
  if (codes.some((c) => !c.means)) ask.push({ key: "codes" });
  const half = sum([...tally], ([c, n]) => (HALF.has(c) && means.get(c) === "present" ? n : 0));
  if (half) notes.push(`${plural(half, "half day is", "half days are")} saved as present.`);

  const marks = new Map();
  for (const m of raw) {
    const status = means.get(m.code);
    if (!status || status === "skip") continue;
    const key = `${m.student.id}|${m.date}`;
    const before = marks.get(key);
    if (before && before.status !== status) { before.clash = true; skipped.push({ row: m.no, who: `${m.student.name}, ${place(m.student)}`, why: `Two different marks for ${nice(m.date)}.` }); continue; }
    if (!before) marks.set(key, { student: m.student, date: m.date, status });
  }
  const list = [...marks.values()].filter((m) => !m.clash);
  const dates = [...new Set(list.map((m) => m.date))].sort();
  const [from, to] = [dates[0] || on, dates.at(-1) || on];

  // Leave the school has already approved here is leave, even if the ERP calls it absent.
  const leave = group(await q("SELECT student_id, from_date, to_date FROM leave_requests WHERE school_id=$1 AND status='approved' AND from_date <= $2 AND to_date >= $3", [school, to, from]));
  let onLeave = 0;
  for (const m of list) if (m.status === "absent" && (leave.get(m.student.id) || []).some((l) => l.from_date <= m.date && m.date <= l.to_date)) { m.status = "excused"; onLeave++; }
  if (onLeave) notes.push(`${plural(onLeave, "absence is", "absences are")} on approved leave here, and will be saved as leave.`);

  const saved = new Map((await q("SELECT student_id, date, status FROM attendance WHERE school_id=$1 AND date >= $2 AND date <= $3", [school, from, to])).map((r) => [`${r.student_id}|${r.date}`, r.status]));
  const status = (m) => saved.get(`${m.student.id}|${m.date}`);
  const added = list.filter((m) => !status(m));
  const differ = list.filter((m) => status(m) && status(m) !== m.status);
  const keep = opt.saved === "keep";
  const todo = [...added, ...(keep ? [] : differ)];
  const absentToday = todo.filter((m) => m.date === on && m.status === "absent");
  const tells = absentToday.length > 0 && Boolean(await one(q, "SELECT 1 FROM automations WHERE school_id=$1 AND key='absent' AND enabled", [school]));
  const people = group(list.map((m) => ({ ...m, student_id: m.student.id })));
  const n = (ms, s) => ms.filter((m) => m.status === s).length;
  return {
    ask, skipped, notes, codes, month, day,
    differ: differ.length, usesSaved: differ.length > 0,
    absentToday: absentToday.length, tells,
    count: todo.length,
    button: `Save attendance of ${plural(new Set(todo.map((m) => m.student.id)).size, "student")}`,
    figures: [
      { label: "Students", value: String(people.size) },
      { label: dates.length === 1 ? "Day" : "Days", value: dates.length === 1 ? nice(from) : String(dates.length), note: dates.length > 1 ? `${nice(from)} to ${nice(to)}` : undefined },
      { label: "New entries", value: String(added.length) },
      { label: "Different from here", value: String(differ.length) },
    ],
    table: { head: ["Student", "Class", "Present", "Absent", "Late", "On leave"],
      rows: [...people.values()].sort((a, b) => byPlace(a[0].student, b[0].student)).slice(0, 100).map((ms) => [ms[0].student.name, place(ms[0].student), n(ms, "present"), n(ms, "absent"), n(ms, "late"), n(ms, "excused")]) },
    async write(file_) {
      for (let i = 0; i < todo.length; i += 5000) {
        const part = todo.slice(i, i + 5000);
        await q(`INSERT INTO attendance (school_id, student_id, date, present, status, reason, marked_by)
          SELECT $1, x.id, x.day, x.status IN ('present','late'), x.status, x.reason, $2 FROM unnest($3::int[], $4::text[], $5::text[], $6::text[]) AS x(id, day, status, reason)
          ON CONFLICT (student_id, date) DO UPDATE SET present=excluded.present, status=excluded.status, reason=excluded.reason, marked_by=excluded.marked_by`,
        [school, user.id, part.map((m) => m.student.id), part.map((m) => m.date), part.map((m) => m.status), part.map((m) => (status(m) ? "Changed by an upload from the ERP" : ""))]);
      }
      // Parents hear about today only. A month of old absences arriving at once is not news.
      await notify(q, school, absentToday.map((m) => m.student.id), "absent", `Marked absent on ${on}`);
      await audit(q, user, "erp.attendance", "import", null, { file: file_, from, to, added: added.length, changed: keep ? 0 : differ.length,
        most: keep ? [] : differ.slice(0, 25).map((m) => [m.student.id, m.date, status(m), m.status]) });
      return { said: `Attendance saved for ${plural(new Set(todo.map((m) => m.student.id)).size, "student")}, ${dates.length === 1 ? nice(from) : plural(dates.length, "day")}.`, changed: todo.length, runNow: absentToday.length > 0 };
    },
  };
}

/* ---------- marks ---------- */

const NOT_SUBJECT = /^((s|sr|sl|serial|roll|exam roll|seat) ?(no|number|num)?|(grand |sub )?total.*|sum|average|avg|per(cent(age)?)?|%.*|.*(percent|percentage)$|cgpa|gpa|(overall |final )?(grade|result|rank|position|status|remarks?)|.*rank$|.*remarks?$|division|div|house|gender|sex|dob|date of birth|.*date.*|.*attendance.*|.*days?|aadhaa?r.*|address|category|religion|caste|session|year|email.*|pass fail|promoted.*)$/;
const ALIAS = [["maths", "math", "mathematics", "mathamatics"], ["science", "sci", "general science", "gen science"], ["social science", "social studies", "sst", "s st", "s s t", "s sc", "social", "so science", "soc science"], ["english", "eng", "english language"], ["hindi", "hin"],
  ["computer", "computers", "comp", "computer science", "comp sc", "cs", "ict", "it"], ["evs", "environmental studies", "environment"], ["sanskrit", "sans", "skt"], ["general knowledge", "gk", "g k"], ["physics", "phy"], ["chemistry", "chem", "che"], ["biology", "bio"],
  ["accountancy", "accounts", "acc"], ["business studies", "bst", "b st", "business"], ["economics", "eco"], ["physical education", "phy edu", "pe", "p e", "phe", "ph ed"], ["art", "drawing", "arts"]];
const subjectKey = (name) => { const h = plain(name).replace(/&/g, "and"); return ALIAS.find((a) => a.includes(h))?.[0] || h; };
const LONG = (key) => (key === "evs" ? "EVS" : key.replace(/(^|\s)[a-z]/g, (c) => c.toUpperCase()));
const titled = (name) => (name.length > 4 && name === name.toUpperCase() ? name.toLowerCase().replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase()) : name);
/* "Maths (80)", "Maths /80" and "Maths [MM 80]" give the name and what it is out of. */
function subjectHeading(h) {
  const m = /^(.*?)[\s\-:]*[([/]\s*(?:out of|max(?:imum)?(?: marks?)?|m\.?m\.?|marks?)?[\s.:-]*(\d{1,4})\s*(?:marks?)?\s*[)\]]?$/i.exec(h);
  return m && m[1].trim() ? { name: m[1].trim(), max: Number(m[2]) } : { name: h.trim(), max: 0 };
}
const ABSENT = new Set(["AB", "ABS", "ABSENT", "A"]);
const scoreOf = (raw) => {
  const v = raw.toUpperCase().replace(/\s+/g, "");
  if (v === "" || /^[-–]+$/.test(v)) return null; // not marked yet
  if (ABSENT.has(v)) return "AB";
  return /^(\d+(\.\d*)?|\.\d+)$/.test(v) ? Number(v) : NaN;
};

async function planMarks(q, user, sheet, opt) {
  const school = user.school_id;
  const has = (k) => k in sheet.columns;
  const long = has("subject") && has("score");
  const ask = [];
  const notes = [];
  const existing = await q("SELECT id, name, cls, section, date, kind, published_at FROM exams WHERE school_id=$1 ORDER BY date DESC, id DESC", [school]);
  const exams = [...new Map(existing.map((e) => [`${e.name.toLowerCase()}|${e.date}`, { name: e.name, date: e.date, kind: e.kind }])).values()].slice(0, 60);

  // A file can hold more than one exam. One at a time is brought in.
  const fileExams = has("exam") ? [...new Set(sheet.body.map((r) => r.cell("exam")).filter(Boolean))].slice(0, 60) : [];
  const which = fileExams.length > 1 ? (fileExams.includes(opt.fileExam) ? opt.fileExam : "") : fileExams[0] || "";
  if (fileExams.length > 1) ask.push({ key: "fileExam", options: fileExams, value: which, sure: Boolean(which) });
  if (fileExams.length > 1 && !which) return { ask, exams };
  const body = which ? sheet.body.filter((r) => r.cell("exam") === which) : sheet.body;

  const students = await allStudents(q, school);
  const { rows, skipped } = matchRows({ ...sheet, body }, students);

  let target = null;
  if (opt.exam && typeof opt.exam === "object" && opt.exam.name) target = { name: text(opt.exam.name, "Exam name", { max: 80 }), date: date(opt.exam.date, "Exam date"), kind: oneOf(opt.exam.kind || "", KINDS, "Exam type") };
  const likely = target ? null : exams.find((e) => which && e.name.toLowerCase() === which.toLowerCase());
  ask.push({ key: "exam", value: target || (likely ? { ...likely } : { name: which, date: "", kind: "" }), sure: Boolean(target) });

  /* The class's own exam of this name and day; one made for the whole class counts for each of its sections. */
  const examFor = (s) => target && (existing.find((e) => e.date === target.date && e.name.toLowerCase() === target.name.toLowerCase() && e.cls === s.cls && e.section === s.section)
    || existing.find((e) => e.date === target.date && e.name.toLowerCase() === target.name.toLowerCase() && e.cls === s.cls && e.section === ""));
  const inUse = [...new Set(rows.map((r) => examFor(r.student)?.id).filter(Boolean))];
  const papers = inUse.length ? await q("SELECT exam_id, subject, max_marks FROM exam_subjects WHERE school_id=$1 AND exam_id = ANY($2::int[])", [school, inUse]) : [];
  const names = [...papers.map((p) => p.subject), ...(await q("SELECT name FROM subjects WHERE school_id=$1 UNION SELECT subject FROM exam_subjects WHERE school_id=$1 UNION SELECT subject FROM subject_teachers WHERE school_id=$1", [school])).map((r) => r.name)];
  // The school's own word for it; failing that, a short form such as "S.St" is written out.
  const ours = (name) => names.find((n) => subjectKey(n) === subjectKey(name)) || (name.length <= 5 && ALIAS.some((a) => a[0] === subjectKey(name)) && LONG(subjectKey(name))) || titled(name);

  // A row such as "Maximum marks | 80 | 80 | 50" under the headings.
  const maxRows = long ? [] : body.filter((r) => /^(max|maximum|full|out of)( marks?)?$|^(mm|m m)$/.test(plain(r.cell("name") || r.cell("admission_no") || r.row.find(Boolean))));
  const maxRow = maxRows[0];
  const students_ = rows.filter((r) => !maxRows.some((m) => m.no === r.no));
  const skipped_ = skipped.filter((s) => !maxRows.some((m) => m.no === s.row));

  // Which columns, or which words in the subject column, are subjects.
  const given = opt.subjects && typeof opt.subjects === "object" ? opt.subjects : {};
  const found = [];
  if (long) {
    for (const [key, list] of group(students_.map((r) => ({ key: r.cell("subject"), r })), "key")) if (key) {
      found.push({ key, heading: key, name: key, max: Math.max(0, ...list.map(({ r }) => amountOf(r.cell("max")) || 0)), n: list.filter(({ r }) => scoreOf(r.cell("score")) !== null).length, use: true, cell: (r) => (r.cell("subject") === key ? r.cell("score") : "") });
    }
  } else {
    // One column called only "Marks" is one subject's marks; the person says which subject.
    const taken = new Set(Object.entries(sheet.columns).filter(([k]) => k !== "score").map(([, i]) => i));
    for (const [i, h] of sheet.headings.entries()) {
      if (!h || taken.has(i)) continue;
      const { name: written, max } = subjectHeading(h);
      const name = i === sheet.columns.score ? "" : written;
      if (NOT_SUBJECT.test(plain(name))) continue;
      const cells = students_.map((r) => scoreOf(r.row[i] || "")).filter((v) => v !== null);
      const numbers = cells.filter((v) => typeof v === "number" && !Number.isNaN(v)).length;
      const big = cells.filter((v) => v > 1000).length;
      if (!cells.length || ((numbers < cells.length / 2 || big > cells.length / 2) && !(String(i) in given))) continue; // grades, words or ID numbers, not marks
      const row = maxRow ? amountOf(maxRow.row[i]) || 0 : 0;
      found.push({ key: String(i), heading: h, name, max: max || row, n: cells.length, use: true, cell: (r) => r.row[i] || "" });
    }
  }
  if (!found.length) return { ask: [{ key: "columns", fields: ["subject", "score"] }], exams, notes: ["We found no column with marks in it."] };
  const subjects = found.slice(0, 40).map((f) => {
    const g = given[f.key] && typeof given[f.key] === "object" ? given[f.key] : {};
    const name = g.name ? text(g.name, "Subject", { max: 60 }) : f.name && ours(f.name).slice(0, 60);
    const paper = papers.find((p) => p.subject.toLowerCase() === name.toLowerCase());
    const told = g.max !== undefined && g.max !== "" ? whole(g.max, `${name}: maximum marks`, { min: 1, max: 1000 }) : f.max;
    return { key: f.key, heading: f.heading, name, max: told || paper?.max_marks || 100, assumed: !told && !paper, told: Boolean(told), n: f.n, use: g.use !== false, cell: f.cell };
  });
  const using = subjects.filter((s) => s.use);
  const nameless = using.find((s) => !s.name);
  if (nameless) notes.push(`Say which subject the column "${nameless.heading}" is for.`);
  const twice = using.find((s, i) => s.name && using.findIndex((x) => x.name.toLowerCase() === s.name.toLowerCase()) < i);
  if (twice) notes.push(`Two columns are both called ${twice.name}. Leave one of them out, or give it another name.`);
  if (using.some((s) => s.assumed)) notes.push(`The file does not say what ${using.filter((s) => s.assumed).map((s) => s.name).join(", ")} ${using.filter((s) => s.assumed).length === 1 ? "is" : "are"} out of. We took 100. If that is wrong, change it under Subjects in this file.`);

  const before = new Map(inUse.length ? (await q("SELECT exam_id, student_id, subject, score, absent FROM marks WHERE school_id=$1 AND exam_id = ANY($2::int[])", [school, inUse])).map((m) => [`${m.exam_id}|${m.student_id}|${m.subject.toLowerCase()}`, m.absent ? "AB" : m.score]) : []);
  const classes = new Map(); // one entry for each exam that is, or would be, written to
  const leave = (r, why) => skipped_.push({ row: r.no, who: `${r.student.name}, ${place(r.student)}`, why });
  const seen = new Map();
  for (const r of students_) {
    const exam = examFor(r.student);
    const key = exam ? `e${exam.id}` : place(r.student);
    const c = classes.get(key) || { exam, cls: r.student.cls, section: exam ? exam.section : r.student.section, marks: [], kids: new Set(), refused: new Map() };
    classes.set(key, c);
    for (const s of using) {
      const score = scoreOf(s.cell(r));
      if (score === null) continue;
      if (Number.isNaN(score)) { leave(r, `${s.name}: "${s.cell(r)}" is not a mark. Use a number, or AB for absent.`); continue; }
      const paper = exam && papers.find((p) => p.exam_id === exam.id && p.subject.toLowerCase() === s.name.toLowerCase());
      if (paper && s.told && paper.max_marks !== s.max) { c.refused.set(s.name, `${s.name} is out of ${paper.max_marks} in School247 and out of ${s.max} in the file.`); continue; }
      const max = paper ? paper.max_marks : s.max;
      if (score !== "AB" && score > max) { leave(r, `${s.name}: ${score} is more than ${max}, the most it can be.`); continue; }
      const id = `${r.student.id}|${s.name.toLowerCase()}`;
      if (seen.has(id)) { if (seen.get(id) !== score) leave(r, `${s.name}: a second, different mark for the same child.`); continue; }
      seen.set(id, score);
      c.kids.add(r.student.id);
      const old = exam ? before.get(`${exam.id}|${r.student.id}|${s.name.toLowerCase()}`) : undefined;
      c.marks.push({ student: r.student, subject: paper ? paper.subject : s.name, max, score, old, state: old === undefined ? "new" : old === score ? "same" : "differ" });
    }
  }
  const keep = opt.saved === "keep";
  const roll = group(students.filter((s) => s.active).map((s) => ({ ...s, key: s.cls })), "key");
  const plans = [...classes.values()].sort((a, b) => place(a).localeCompare(place(b), undefined, { numeric: true })).map((c) => {
    const todo = c.marks.filter((m) => m.state === "new" || (m.state === "differ" && !keep));
    // Results parents can already see are changed by hand, with a reason, never by a file.
    const locked = Boolean(c.exam?.published_at && todo.length);
    if (locked) skipped_.push({ row: null, who: `Class ${place(c)}`, why: `Results are already published, and ${plural(todo.length, "mark")} would change. Correct them in Exams.` });
    for (const why of c.refused.values()) skipped_.push({ row: null, who: `Class ${place(c)}`, why });
    const size = (roll.get(c.cls) || []).filter((s) => !c.section || s.section === c.section).length;
    return { ...c, todo: locked ? [] : todo, locked, size, n: (s) => c.marks.filter((m) => m.state === s).length };
  });
  const total = sum(plans, (p) => p.todo.length);
  const differ = sum(plans.filter((p) => !p.locked), (p) => p.n("differ"));
  return {
    ask, skipped: skipped_, notes, exams, blocked: Boolean(twice || nameless),
    subjects: subjects.map(({ cell: _, told: _told, ...s }) => s),
    differ, usesSaved: differ > 0,
    count: total,
    button: `Save ${plural(total, "mark")}`,
    figures: [
      { label: "Students", value: String(sum(plans, (p) => p.kids.size)) },
      { label: "Subjects", value: String(using.length) },
      { label: "New marks", value: String(sum(plans, (p) => p.n("new"))) },
      { label: "Different from here", value: String(sum(plans, (p) => p.n("differ"))) },
    ],
    table: { head: ["Class", "Exam in School247", "In the file", "New", "Changed", "Same"],
      rows: plans.map((p) => [place(p), p.locked ? "Published, left alone" : p.exam ? "Already there" : "Will be made", `${p.kids.size} of ${plural(p.size, "student")}`, p.n("new"), p.n("differ"), p.n("same")]) },
    async write(file_) {
      const made = [];
      for (const p of plans.filter((x) => x.todo.length)) {
        let id = p.exam?.id;
        if (!id) {
          id = (await one(q, "INSERT INTO exams (school_id, name, cls, section, date, kind) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [school, target.name, p.cls, p.section, target.date, target.kind])).id;
          await audit(q, user, "exam.created", "exam", id, { name: target.name, cls: p.cls, section: p.section });
          made.push(id);
        }
        const need = [...new Map(p.todo.map((m) => [m.subject.toLowerCase(), m])).values()];
        await q(`INSERT INTO exam_subjects (school_id, exam_id, subject, max_marks) SELECT $1, $2, x.subject, x.max FROM unnest($3::text[], $4::int[]) AS x(subject, max) ON CONFLICT (exam_id, subject) DO NOTHING`,
          [school, id, need.map((m) => m.subject), need.map((m) => m.max)]);
        await q(`INSERT INTO marks (school_id, exam_id, student_id, subject, score, absent)
          SELECT $1, $2, x.id, x.subject, x.score, x.absent FROM unnest($3::int[], $4::text[], $5::float8[], $6::boolean[]) AS x(id, subject, score, absent)
          ON CONFLICT (exam_id, student_id, subject) DO UPDATE SET score=excluded.score, absent=excluded.absent`,
        [school, id, p.todo.map((m) => m.student.id), p.todo.map((m) => m.subject), p.todo.map((m) => (m.score === "AB" ? null : m.score)), p.todo.map((m) => m.score === "AB")]);
      }
      await audit(q, user, "erp.marks", "import", null, { file: file_, exam: target.name, date: target.date, classes: plans.filter((p) => p.todo.length).map(place), added: sum(plans, (p) => p.todo.filter((m) => m.state === "new").length),
        changed: sum(plans, (p) => p.todo.filter((m) => m.state === "differ").length), most: plans.flatMap((p) => p.todo.filter((m) => m.state === "differ")).slice(0, 25).map((m) => [m.student.id, m.subject, m.old, m.score]) });
      return { said: `${plural(total, "mark")} saved for ${target.name}.${made.length ? ` The exam was made for ${plural(made.length, "class", "classes")}.` : ""} Parents see nothing until you publish the results.`, changed: total };
    },
  };
}

const PLANS = { fees: planFees, attendance: planAttendance, marks: planMarks };

export function erpRoutes(api, { db, after }) {
  const kindOf = (req) => {
    const kind = oneOf(req.body.kind, UPLOADS, "What the file holds");
    // Fees belong to the owner here, as they do everywhere else in School247.
    if (kind === "fees" && !can.is(req.user, "fees")) throw new ApiError(403, "Only the owner can update fees from a file.");
    return kind;
  };
  const plan = async (q, req, kind) => {
    const opt = req.body.options && typeof req.body.options === "object" ? req.body.options : {};
    const sheet = openSheet(req.body.table, kind, opt.columns && typeof opt.columns === "object" ? opt.columns : {});
    return { sheet, p: await PLANS[kind](q, req.user, sheet, opt) };
  };
  /* What still has to be answered. A question that already has a sure answer is sent along so it can be changed, and does not hold anything up. */
  const open = (p) => (p.ask || []).filter((a) => !a.sure);

  api.get("/erp", can("import"), async (req, res) => {
    const rows = await db.query(`SELECT e.id, e.kind, e.file, e.said, e.at, u.name AS who FROM erp_uploads e LEFT JOIN users u ON u.id = e.user_id WHERE e.school_id=$1 ORDER BY e.id DESC LIMIT 30`, [req.user.school_id]);
    const last = await db.query("SELECT kind, max(at) AS at FROM erp_uploads WHERE school_id=$1 GROUP BY kind", [req.user.school_id]);
    res.json({ last: Object.fromEntries(last.map((l) => [l.kind, l.at])), uploads: rows });
  });

  /* Changes nothing. */
  api.post("/erp/check", can("import"), async (req, res) => {
    const { sheet, p } = await plan(db.query, req, kindOf(req));
    const { write: _, ...said } = p;
    res.json({
      ...said, skipped: (said.skipped || []).slice(0, 300), left: (said.skipped || []).length,
      ready: !open(p).length && !p.blocked && p.count > 0,
      headings: sheet.headings.map((h, i) => ({ i, h })).filter((x) => x.h), columns: sheet.columns, unsure: sheet.unsure, fields: sheet.fields, rows: sheet.body.length,
    });
  });

  api.post("/erp/save", can("import"), async (req, res) => {
    const kind = kindOf(req);
    const file = text(req.body.file, "File name", { required: false, max: 200 });
    const done = await db.tx(async (q) => {
      // Locked first, so that a payment taken or a mark typed at this moment is either in the count or waits for it.
      await lockSchool(q, req.user.school_id);
      const { p } = await plan(q, req, kind);
      if (open(p).length || p.blocked) throw bad("Something about this file still has to be answered. Check it again.");
      if (!p.count) throw bad("There is nothing in this file to change.");
      const result = await p.write(file);
      await q("INSERT INTO erp_uploads (school_id, user_id, kind, file, said) VALUES ($1,$2,$3,$4,$5)", [req.user.school_id, req.user.id, kind, file, result.said]);
      return result;
    });
    if (done.runNow) await after?.(req);
    res.json({ ok: true, said: done.said, changed: done.changed });
  });
}
