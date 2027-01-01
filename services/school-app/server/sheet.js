/*
 * Reading a table that some other software made. Every ERP lays its Excel file out in its own way: the school's name and
 * a title on top, headings with names of their own, a line for each class, totals at the bottom. This file finds the
 * headings, works out which column is which, and finds the student each row is about. It never guesses silently:
 * whatever it is not sure of is handed back as a reason, so a person can decide.
 */
import { bad, isDate } from "./util.js";

/* "Adm. No." and "ADM NO" are the same heading. */
export const plain = (v) => String(v ?? "").toLowerCase().replace(/['’`]/g, "").replace(/[\s._\-–/:#*]+/g, " ").trim();
const letters = (v) => String(v ?? "").toLowerCase().replace(/[^\p{L}\p{M}\d\s]/gu, " ").replace(/\s+/g, " ").trim();

/* ---------- numbers and dates as people type them ---------- */

/* "₹ 1,500.00", "1500/-" and "Rs. 1,500 Dr" are 1500. Money the school owes the parent ("500 Cr", "-500", "(500)") is below zero. Not a number gives NaN. */
export function amountOf(value) {
  let v = String(value ?? "").trim();
  if (v === "" || /^(-+|–|nil|na|n\/a)$/i.test(v)) return 0;
  const owed = /\bcr\.?$/i.test(v) || /^\(.*\)$/.test(v);
  v = v.replace(/^\((.*)\)$/, "$1").replace(/(\/-|\b(dr|cr)\.?)$/i, "").replace(/^(₹|rs\.?|inr)\s*/i, "").replace(/[,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(v)) return NaN;
  const n = Math.round(Number(v));
  return owed ? -Math.abs(n) : n;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthNo = (word) => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;
const two = (n) => String(n).padStart(2, "0");
const fullYear = (y) => (y.length === 2 ? `20${y}` : y);
/* 31/12/2026, 31-Dec-26, 31.12.2026 and 2026-12-31 all give 2026-12-31. The day comes before the month, as in India. Anything else gives "". */
export function dateOf(value) {
  const v = String(value ?? "").trim().replace(/[T\s]+\d{1,2}:\d{2}.*$/, "");
  let m;
  let iso = "";
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(v))) iso = `${m[1]}-${two(m[2])}-${two(m[3])}`;
  else if ((m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})$/.exec(v))) iso = `${fullYear(m[3])}-${two(m[2])}-${two(m[1])}`;
  else if ((m = /^(\d{1,2})(?:st|nd|rd|th)?[-/. ]*([a-z]{3,9})\.?[-/., ]*(\d{4}|\d{2})$/i.exec(v)) && monthNo(m[2])) iso = `${fullYear(m[3])}-${two(monthNo(m[2]))}-${two(m[1])}`;
  return isDate(iso) ? iso : "";
}
/* A month written in a title: "December 2026", "Dec-26", "12/2026". */
export function monthIn(text) {
  let m;
  if ((m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,'’./-]*(20\d{2}|\d{2})\b/i.exec(text))) return `${fullYear(m[2])}-${two(monthNo(m[1]))}`;
  if ((m = /(?:^|[^\d/.-])(0?[1-9]|1[0-2])[/-](20\d{2})\b/.exec(text))) return `${m[2]}-${two(m[1])}`;
  return "";
}
export const dateIn = (text) => { for (const bit of String(text).match(/\d{1,4}[-/. ](?:\d{1,2}|[a-z]{3,9})[-/. ,]+\d{2,4}/gi) || []) { const d = dateOf(bit); if (d) return d; } return ""; };

/*
 * A heading that stands for one day of a monthly register: "1", "01", "1 Mon", "Day 1", "01-Dec", "01/12/2026".
 * Returns { date } when the whole date is there, { day, month } or { day } when part of it is, and null for anything else.
 */
export function dayHeading(value) {
  const v = String(value ?? "").trim();
  const date = dateOf(v);
  if (date) return { date };
  let m;
  if ((m = /^(?:day|d)?[\s.-]*(\d{1,2})(?:st|nd|rd|th)?[\s(,.-]*(?:(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*|s|m|t|w|f|su|mo|tu|we|th|fr|sa)?\)?$/i.exec(v))
    || (m = /^(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*[\s(,.-]*(\d{1,2})\)?$/i.exec(v))) { const day = Number(m[1]); return day >= 1 && day <= 31 ? { day } : null; }
  if ((m = /^(\d{1,2})[-/. ]([a-z]{3,9})$/i.exec(v)) && monthNo(m[2])) return { day: Number(m[1]), month: monthNo(m[2]) };
  if ((m = /^(\d{1,2})[/.-](\d{1,2})$/.exec(v)) && Number(m[2]) <= 12) return { day: Number(m[1]), month: Number(m[2]) };
  return null;
}

/* ---------- headings ---------- */

const WHO = {
  admission_no: ["Admission no", (h) => /^(adm|admn|admsn|admission|scholar|enrol?l?ment|regn?|regd|registration|student|gr|ledger)( register| reg)? (no|number|num|id|code)$|^(admission|enrol?l?ment|student ?id|admno)$/.test(h)],
  name: ["Student name", (h) => /^((students?|childs?|pupils?|scholars?|candidates?) )?(full )?name( of (the )?(student|child|pupil|candidate))?$|^student$|^student name\b/.test(h)],
  cls: ["Class", (h, kind) => /^(class|cls|std|standard|class name|class ?(and|&)? ?(section|sec)|class ?\(?sec(tion)?\)?)$/.test(h) || (kind !== "marks" && h === "grade")],
  section: ["Section", (h, kind) => /^(section|sec|section name)$/.test(h) || (kind !== "marks" && /^(div|division)$/.test(h))],
  parent: ["Parent name", (h) => /^(father|mother|parent|guardian)s?( name)?$/.test(h)],
  phone: ["Phone", (h) => /(mobile|phone|contact|whatsapp)/.test(h)],
};
const OWES = /(balance|pending|outstanding|unpaid|arrear|\bdues?\b|payable now)/;
const NOT_MONEY = /(date|\bdt\b|month|period|till|upto|up to|days|from|status|since|reminder|\bby\b|\bon\b)/;
const WHAT = {
  fees: {
    pending: ["Pending amount", (h) => OWES.test(h) && !NOT_MONEY.test(h.replace(/ (as on|till|upto|up to) \d.*$/, ""))],
    total: ["Total fee", (h) => /^((total|net|gross|annual|yearly) )*(fees?|amount|demand|payable|charged|billed)( (amount|payable|demand|charged|billed|total))*$|^total$/.test(h)],
    paid: ["Paid", (h) => /(paid|received|collected|deposited|collection)/.test(h) && !/unpaid/.test(h) && !NOT_MONEY.test(h) && !/(mode|last)/.test(h)],
    due_date: ["Due date", (h) => /^(fee |payment )?(due|last) (date|dt|on)$/.test(h)],
  },
  attendance: {
    date: ["Date", (h) => /^((attendance|att|attn) )?(date|dt|day)$/.test(h)],
    status: ["Present or absent", (h) => /^((attendance|att|attn)( status| mark)?|status|present absent|p a|am status|mark)$/.test(h)],
  },
  marks: {
    exam: ["Exam", (h) => /^(exam|examination|test|assessment|term)( name)?$/.test(h)],
    subject: ["Subject", (h) => /^subject( name)?$/.test(h)],
    score: ["Marks", (h) => /^(marks?|score)( (obtained|secured|scored|got))?$|^(obtained|secured)( marks?)?$/.test(h)],
    max: ["Out of", (h) => /^(max|maximum|full|out of)( marks?)?$|^total marks?$|^(mm|m m)$/.test(h)],
  },
};
const TOTAL_ROW = /^((grand|sub|class|section|page|net) )*totals?\b/;

/*
 * Finds the row of headings and says which column is which. picked lets a person correct it: { pending: 7 } or { pending: -1 } for "none".
 * Returns the headings, the columns, everything written above them, and the rows below with their real row numbers.
 */
export function openSheet(table, kind, picked = {}) {
  if (!Array.isArray(table) || !table.length) throw bad("The file is empty.");
  if (table.length > 40000) throw bad("This file has more than 40,000 rows. Save it class by class and upload each one.");
  const rows = table.map((r) => (Array.isArray(r) ? r.slice(0, 200) : []).map((c) => String(c ?? "").trim().slice(0, 300)));
  const rules = { ...WHO, ...WHAT[kind] };
  const keysIn = (row) => new Set(row.flatMap((c) => { const h = plain(c); return h ? Object.keys(rules).filter((k) => rules[k][1](h, kind)) : []; }));
  let at = -1;
  let best = 1.5;
  for (const [i, row] of rows.slice(0, 40).entries()) {
    const found = keysIn(row);
    if (!found.has("name") && !found.has("admission_no")) continue;
    const score = found.size + (kind === "attendance" ? Math.min(3, row.filter((c) => dayHeading(c)).length) : 0) + (kind === "marks" ? 1 : 0);
    if (score > best) { best = score; at = i; }
  }
  if (at < 0) throw bad("We could not find the row of headings. The file needs one row that names the columns, such as Admission no, Student name and Class.");
  const headings = rows[at];
  const columns = {};
  const unsure = [];
  for (const key of Object.keys(rules)) {
    if (key in picked) { if (Number.isInteger(picked[key]) && picked[key] >= 0 && picked[key] < headings.length) columns[key] = picked[key]; continue; }
    const taken = new Set([...Object.values(columns), ...Object.values(picked)]);
    const hits = headings.map((h, i) => i).filter((i) => headings[i] && !taken.has(i) && rules[key][1](plain(headings[i]), kind));
    if (!hits.length) continue;
    // An ERP often has several amounts side by side. The one that says net, total or closing is the whole of it; otherwise the last.
    const whole = key === "pending" && hits.length > 1 && hits.filter((i) => /\b(net|total|closing|grand)\b/.test(plain(headings[i]))).at(-1);
    columns[key] = whole || whole === 0 ? whole : key === "pending" ? hits.at(-1) : hits[0];
    if (key === "pending" && hits.length > 1) unsure.push(key);
  }

  const head = headings.map(plain).join("|");
  const body = [];
  let group = "";
  for (const [i, row] of rows.entries()) {
    if (i <= at) continue;
    const filled = row.filter(Boolean);
    if (!filled.length || row.map(plain).join("|") === head) continue; // blank, or the headings printed again on a new page
    // A line on its own such as "Class : 5-A" is about the rows under it.
    const line = filled.length <= 3 && /^(?:class|std|standard|grade)\b[\s.:-]*(.*)$/i.exec(filled.join(" "));
    if (line && !(columns.cls >= 0 && row[columns.cls] && row[columns.name])) { group = line[1].replace(/\s*(section|sec)\b[\s.:-]*/i, "-").trim(); continue; }
    const cell = (key) => (key in columns ? row[columns[key]] || "" : "");
    if (TOTAL_ROW.test(plain(filled[0])) || TOTAL_ROW.test(plain(cell("name")))) continue;
    body.push({ no: i + 1, row, cell, group });
  }
  return {
    kind, at, headings, columns, unsure, body,
    above: rows.slice(0, at).flat().filter(Boolean).join(" | "),
    fields: Object.fromEntries(Object.entries(rules).map(([k, [label]]) => [k, label])),
  };
}

/* ---------- finding the student ---------- */

const ROMAN = ["", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"];
/* The school's own name for a class written another way: "V - A", "5th A", "Class 05" and "5A" are all class 5, or 5 and section A. */
const noClassWord = (v) => v.replace(/^(class|grade|std|standard)\b[\s.:-]*/i, "").trim();
export function classReader(known) {
  // A school whose classes are called "Grade 5" is found by "5" too.
  const names = new Map([...known.map((k) => [noClassWord(k).toLowerCase(), k]), ...known.map((k) => [k.toLowerCase(), k])]);
  const as = (value) => {
    const v = value.trim().toLowerCase().replace(/^(\d+)(st|nd|rd|th)$/, "$1");
    return names.get(v) ?? (/^\d+$/.test(v) ? names.get(String(Number(v))) ?? names.get(ROMAN[Number(v)]) : ROMAN.indexOf(v) > 0 ? names.get(String(ROMAN.indexOf(v))) : undefined);
  };
  return (value, section = "") => {
    const v = noClassWord(String(value || "").trim());
    const sec = String(section || "").trim().toUpperCase();
    if (!v) return { cls: "", section: sec };
    const direct = as(v);
    if (direct !== undefined) return { cls: direct, section: sec };
    const parts = /^(.+?)[\s\-/(:,]+([a-z0-9]{1,8})\)?$/i.exec(v) || /^(.+?)([a-z])$/i.exec(v);
    const split = parts && as(parts[1]);
    return split !== undefined && split !== null ? { cls: split, section: sec || parts[2].toUpperCase() } : { cls: v, section: sec, unknown: true };
  };
}

/*
 * For adding students: gives the school's own way of writing a class, or null to keep what the file says.
 * A class the school does not have yet follows the others, so "IX" is 9 in a school with a class 5, and not a second way of naming classes.
 */
export function ownClass(known) {
  const read = classReader(known);
  const digits = known.some((k) => /^\d+$/.test(k));
  const roman = known.some((k) => ROMAN.indexOf(k.toLowerCase()) > 0);
  return (cls, section = "") => {
    const at = read(cls, section);
    // "5 A" is class 5, section A. "11 Science" is not split, as that can be a class of its own.
    if (!at.unknown) return section || !at.section || /^[A-Z]$/.test(at.section) ? at : null;
    const n = ROMAN.indexOf(at.cls.toLowerCase());
    if (n > 0 && digits && !roman) return { cls: String(n), section: at.section };
    if (/^\d+$/.test(at.cls) && roman && !digits && ROMAN[Number(at.cls)]) return { cls: ROMAN[Number(at.cls)].toUpperCase(), section: at.section };
    return null;
  };
}

const TITLES = new Set(["md", "mohd", "mohammad", "mohammed", "muhammad", "mo", "master", "miss", "mr", "ms", "mrs", "kumari", "km", "ku", "baby"]);
const words = (name) => { const all = letters(name).split(" ").filter(Boolean); const own = all.filter((w) => !TITLES.has(w)); return own.length ? own : all; };
const nameKey = (name) => words(name).join(" ");
const pairs = (w) => Array.from({ length: Math.max(0, w.length - 1) }, (_, i) => w.slice(i, i + 2));
function alike(a, b) {
  if (a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)))) return true;
  const [x, y] = [pairs(a), pairs(b)];
  const rest = [...y];
  const both = x.filter((p) => { const i = rest.indexOf(p); if (i >= 0) rest.splice(i, 1); return i >= 0; }).length;
  return x.length + y.length > 0 && (2 * both) / (x.length + y.length) >= 0.45;
}
/* Whether two spellings can be one child. "SHARMA AARAV" and "Aarav Kumar Sharma" can; "Aarav Sharma" and "Diya Sharma" cannot. */
export function sameChild(a, b) {
  const [x, y] = [words(a), words(b)];
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((w) => long.includes(w)) || alike(x[0] || "", y[0] || "") || short.filter((w) => long.includes(w)).length >= 2;
}

const noKey = (v) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, "").replace(/\.0+$/, "");
const phoneKey = (v) => String(v ?? "").replace(/\D/g, "").slice(-10);
const place = (s) => s.cls + (s.section ? `-${s.section}` : "");

/*
 * Gives a function that finds the student a row is about: { student }, or { why } with a reason a person can act on.
 * maybe lists students the row could have been about, so that nobody takes their absence from the file to mean something.
 */
export function studentFinder(students) {
  const add = (map, key, s) => { if (key) map.set(key, [...(map.get(key) || []), s]); };
  const [exact, loose, byName] = [new Map(), new Map(), new Map()];
  for (const s of students) {
    for (const no of new Set([noKey(s.admission_no), noKey(s.enrolment_no)])) {
      add(exact, no, s);
      if (/^\d+$/.test(no)) add(loose, no.replace(/^0+(?=\d)/, ""), s); // Excel turns 0012 into 12
    }
    add(byName, nameKey(s.name), s);
  }
  const here = (list) => { const active = list.filter((s) => s.active); return active.length ? active : list; };
  const readClass = classReader([...new Set(students.map((s) => s.cls))]);
  return ({ cell, group }) => {
    const no = noKey(cell("admission_no"));
    const name = cell("name");
    const at = readClass(cell("cls") || group, cell("section"));
    const label = [name || `No. ${cell("admission_no")}`, at.cls && place(at)].filter(Boolean).join(", ");
    const found = (student) => ({ student, label });
    const fail = (why, maybe = []) => ({ why, label, maybe: maybe.map((s) => s.id) });
    if (no) {
      const hits = here(exact.get(no) || (/^\d+$/.test(no) && loose.get(no.replace(/^0+(?=\d)/, ""))) || []);
      if (hits.length > 1) return fail(`More than one student here has the number ${cell("admission_no")}.`, hits);
      if (hits.length) return !name || sameChild(name, hits[0].name) ? found(hits[0]) : fail(`Number ${cell("admission_no")} is ${hits[0].name} in School247, not ${name}.`, hits);
    }
    if (!name) return fail(`No student here has the number ${cell("admission_no")}.`);
    const all = byName.get(nameKey(name)) || [];
    if (!all.length) return fail("Not in School247. Add this student first.");
    let list = here(all);
    if (at.cls) list = list.filter((s) => s.cls.toLowerCase() === at.cls.toLowerCase() && (!at.section || !s.section || s.section.toUpperCase() === at.section));
    if (!list.length) return fail(`${here(all)[0].name} is in class ${place(here(all)[0])} in School247.`, all);
    if (list.length > 1 && phoneKey(cell("phone"))) { const same = list.filter((s) => phoneKey(s.phone) === phoneKey(cell("phone"))); if (same.length) list = same; }
    if (list.length > 1 && cell("parent")) { const same = list.filter((s) => sameChild(s.parent, cell("parent"))); if (same.length) list = same; }
    if (list.length > 1) return fail(`${list.length} students are called ${name}. Put the admission number in the file.`, list);
    // A child who already has a different number here is a different child, however alike the names are.
    if (no && list[0].admission_no) return fail(`${list[0].name} has the number ${list[0].admission_no} in School247, not ${cell("admission_no")}.`, list);
    return found(list[0]);
  };
}
