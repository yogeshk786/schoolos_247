/* Which fees a student has to pay, and charging them.
   A fee belongs to a class, or to one section of it. Charging it for a period ("Dec 2026", "2026-27") writes one line, or one for each instalment,
   on every student it reaches. Someone who joins later is charged the same periods as their classmates, from the month they joined. */
import { ApiError, bad, text, whole, date, today } from "./util.js";
import { can, audit } from "./access.js";

const one = async (q, sql, params) => (await q(sql, params))[0];
const low = (v) => String(v ?? "").trim().toLowerCase();
const bare = (cls) => low(cls).replace(/^class\s*/, "");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SPAN = { monthly: 1, quarterly: 3, annual: 12 };
/* How many days before a period begins its bill may already be due. */
const LEAD = { monthly: 0, quarterly: 20, annual: 45 };

/* The same day in a later month, or that month's last day if it is shorter. */
export function addMonths(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
export const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/* Whole rupees that add up exactly; the first parts carry the remainder. */
export const split = (total, parts) => Array.from({ length: parts }, (_, i) => Math.floor(total / parts) + (i < total % parts ? 1 : 0));
const monthOf = (iso) => `${iso.slice(0, 7)}-01`;
/* The school year runs from April to March. */
const yearStart = (iso) => `${Number(iso.slice(0, 4)) - (Number(iso.slice(5, 7)) < 4 ? 1 : 0)}-04-01`;
const quarterStart = (iso) => addMonths(yearStart(iso), Math.floor(((Number(iso.slice(5, 7)) + 8) % 12) / 3) * 3);
const BEGIN = { monthly: monthOf, quarterly: quarterStart, annual: yearStart };

/* What a period is usually called: "Dec 2026", "Q3 2026-27" or "2026-27". */
export function periodAt(frequency, on) {
  const m = Number(on.slice(5, 7));
  const from = Number(yearStart(on).slice(0, 4));
  const year = `${from}-${String((from + 1) % 100).padStart(2, "0")}`;
  if (frequency === "monthly") return `${MONTHS[m - 1]} ${on.slice(0, 4)}`;
  return frequency === "quarterly" ? `Q${Math.floor(((m + 8) % 12) / 3) + 1} ${year}` : year;
}

/* Students who share a guardian with a child who joined the school before them. */
export const siblingsAfterFirst = `SELECT DISTINCT l.student_id FROM student_guardians l JOIN students s ON s.id = l.student_id
  WHERE l.school_id=$1 AND s.active AND EXISTS (SELECT 1 FROM student_guardians o JOIN students t ON t.id = o.student_id
    WHERE o.guardian_id = l.guardian_id AND o.school_id = l.school_id AND t.active AND o.student_id < l.student_id)`;
/* The child of a family who joined first pays in full. Brothers and sisters after them get the school's sibling discount, if it is more than their own. */
export async function discounts(q, schoolId) {
  const { sibling_discount: sibling } = await one(q, "SELECT sibling_discount FROM schools WHERE id=$1", [schoolId]);
  const younger = sibling ? new Set((await q(siblingsAfterFirst, [schoolId])).map((r) => r.student_id)) : new Set();
  return (s) => Math.max(s.discount_percent, younger.has(s.id) ? sibling : 0);
}

/* Whether a fee is for a student. A fee for one section takes the place of the whole class's fee of the same name. */
export const reaches = (plan, plans) => (s) => bare(plan.cls) === bare(s.cls) && (plan.section
  ? low(plan.section) === low(s.section)
  : !plans.some((p) => p.section && bare(p.cls) === bare(s.cls) && low(p.section) === low(s.section) && low(p.name) === low(plan.name)));

const keyOf = (plan, l) => `${low(plan.name)}|${low(l.period)}${l.parts === 1 ? "" : `|${l.part}`}`;
/* A period counts as charged however many parts it was split into. */
const isCharged = (keys, plan, l) => {
  const whole_ = `${low(plan.name)}|${low(l.period)}`;
  return keys.has(whole_) || keys.has(keyOf(plan, l)) || (l.parts === 1 && [...keys].some((k) => k.startsWith(`${whole_}|`)));
};

/* The periods of one fee charged so far to these students, newest first, each with its parts and the dates most of them got.
   The amount is always the fee as it is set now. What one child was charged may have been lowered for that child alone. */
export function chargedPeriods(plan, plans, dues) {
  const head = `${low(plan.name)}|`;
  const found = new Map();
  const others = new Map();
  for (const d of dues) {
    if (!d.key.startsWith(head) || (head === "transport|" && !d.plan_id)) continue; // a bus route's bills are not a class fee
    const bracket = / \((\d+)\/(\d+)\)$/.exec(d.title);
    const part = bracket && d.key.endsWith(`|${bracket[1]}`) ? bracket : null;
    const period = d.title.slice(plan.name.length + 3, part ? part.index : undefined);
    // What a child was charged in another class shows they have been charged, but says nothing about what this class pays.
    const from = plans.find((x) => x.id === d.plan_id);
    if (from && bare(from.cls) !== bare(plan.cls)) { others.set(low(period), (others.get(low(period)) || new Set()).add(d.student_id)); continue; }
    const p = found.get(low(period)) || { period, students: new Set(), tally: new Map() };
    found.set(low(period), p);
    p.students.add(d.student_id);
    const line = { period, part: part ? Number(part[1]) : 1, parts: part ? Number(part[2]) : 1, due: d.due_date };
    const id = JSON.stringify(line);
    p.tally.set(id, { line, n: (p.tally.get(id)?.n || 0) + 1 });
  }
  return [...found.values()].map(({ period, students, tally }) => {
    const best = new Map();
    for (const t of tally.values()) { const slot = `${t.line.part}/${t.line.parts}`; if (!(best.get(slot)?.n >= t.n)) best.set(slot, t); }
    // If the class was charged in more than one way, the way most of them got is the one to copy.
    const parts = [...best.values()].sort((a, b) => b.n - a.n)[0].line.parts;
    const known = [...best.values()].map((t) => t.line).filter((l) => l.parts === parts).sort((a, b) => a.part - b.part);
    // A child who joined late may have only the last parts. The dates of the ones before follow from those, a month apart.
    const lines = split(plan.amount, parts).map((amount, i) => ({ period, part: i + 1, parts, amount, due: known.find((l) => l.part === i + 1)?.due ?? addMonths(known[0].due, i + 1 - known[0].part) }));
    return { period, students: new Set([...students, ...(others.get(low(period)) || [])]), lines, first: lines.map((l) => l.due).sort()[0] };
  }).sort((a, b) => b.first.localeCompare(a.first));
}

const plansOf = (q, schoolId) => q("SELECT * FROM fee_plans WHERE school_id=$1 ORDER BY cls, section, name", [schoolId]);
/* The fees, the students and what they have been charged; for one class, or the whole school. */
async function load(q, schoolId, now, cls = "") {
  return {
    plans: await plansOf(q, schoolId),
    students: await q("SELECT id, name, cls, section, admitted_on, discount_percent FROM students WHERE school_id=$1 AND active AND ($2 = '' OR lower(cls) = $2) ORDER BY name, id", [schoolId, bare(cls)]),
    // Older periods say nothing about what to charge now.
    dues: await q(`SELECT d.id, d.student_id, d.plan_id, d.key, d.title, d.amount, d.due_date FROM dues d JOIN students s ON s.id = d.student_id
      WHERE d.school_id=$1 AND d.due_date >= $2 AND s.active AND ($3 = '' OR lower(s.cls) = $3) ORDER BY d.id`, [schoolId, addMonths(now, -18), bare(cls)]),
  };
}
const duesOf = (students, dues) => { const ids = new Set(students.map((s) => s.id)); return dues.filter((d) => ids.has(d.student_id)); };

/* Every fee with how far it has been charged: who it reaches, the newest period, and who in the class was missed. */
export async function planOverview(q, schoolId, now = today()) {
  const { plans, students, dues } = await load(q, schoolId, now);
  return plans.map((plan) => {
    const mine = students.filter(reaches(plan, plans));
    const periods = chargedPeriods(plan, plans, duesOf(mine, dues));
    const last = periods[0];
    // Classes change every April, so what was missed last school year is not this class's to pay.
    const over = last && yearStart(now) > yearStart(addDays(last.first, LEAD[plan.frequency]));
    // Someone who joined after the period was over is not missing from it.
    const missing = last && !over ? mine.filter((s) => !last.students.has(s.id) && !(s.admitted_on && s.admitted_on >= addMonths(monthOf(last.first), SPAN[plan.frequency]))) : [];
    const used = new Set(periods.map((p) => low(p.period)));
    let on = now;
    for (let i = 0; i < 14 && used.has(low(periodAt(plan.frequency, on))); i++) on = addMonths(monthOf(on), SPAN[plan.frequency]);
    return {
      ...plan, students: mine.length,
      last: last && { period: last.period, parts: last.lines[0].parts, due: last.first, charged: last.students.size, missing: missing.map(({ id, name, cls, section }) => ({ id, name, cls, section })) },
      next: { period: periodAt(plan.frequency, on), due: on === now ? addDays(on, 7) : `${on.slice(0, 8)}10` },
    };
  });
}

/* What someone joining a class has to pay. tick marks what is usually charged; the rest is shown with the reason it is left out. */
export async function feesFor(q, schoolId, { cls, section = "", joined, student = 0, now = today() }) {
  // Counted from the month they joined, but never from before this school year. Someone already here with no joining date was here all year.
  const from = joined || (student ? yearStart(now) : now);
  const on = from > yearStart(now) ? from : yearStart(now);
  const { plans, students, dues } = await load(q, schoolId, now, cls);
  const mine = plans.filter((p) => reaches(p, plans)({ cls, section }));
  const have = new Set((student ? await q("SELECT key FROM dues WHERE student_id=$1 AND school_id=$2", [student, schoolId]) : []).map((d) => d.key));
  const lines = mine.flatMap((plan) => {
    const line = (l, tick, note = "") => ({ plan_id: plan.id, name: plan.name, period: l.period, part: l.part, parts: l.parts, amount: l.amount, due: l.due > now ? l.due : addDays(now, 7), tick, note });
    const periods = chargedPeriods(plan, plans, duesOf(students.filter((s) => s.id !== student && reaches(plan, plans)(s)), dues));
    const fresh = { period: periodAt(plan.frequency, on > now ? on : now), part: 1, parts: 1, amount: plan.amount, due: addDays(on > now ? on : now, 7) };
    if (!periods.length) return [line(fresh, true)];
    // A period belongs to now if it began in this month, quarter or school year. Bills often go out a little before it begins.
    const since = addDays(BEGIN[plan.frequency](on), -LEAD[plan.frequency]);
    const current = periods.filter((p) => p.first >= since);
    const all = periods.flatMap((p) => p.lines.map((l) => ({ ...l, current: current.includes(p) }))).filter((l) => l.current || l.due >= monthOf(on)).sort((a, b) => a.due.localeCompare(b.due) || a.part - b.part);
    if (!all.length) return [line(fresh, false, "The class has not been charged for this yet")];
    if (!all.some((l) => l.due >= monthOf(on))) return all.map((l) => line(l, l.period === current[0].period));
    return all.map((l) => (l.due >= monthOf(on) ? line(l, true) : line(l, false, "Was due before they joined")));
  });
  const byId = new Map(mine.map((p) => [p.id, p]));
  return { set: mine.length > 0, lines: lines.filter((l) => !isCharged(have, byId.get(l.plan_id), l)) };
}

const write = (q, schoolId, studentId, plan, l, discount) => q("INSERT INTO dues (school_id, student_id, plan_id, key, title, amount, discount, due_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
  [schoolId, studentId, plan.id, keyOf(plan, l), `${plan.name} · ${l.period}${l.parts === 1 ? "" : ` (${l.part}/${l.parts})`}`, l.amount, Math.min(discount, l.amount), l.due]);
/* One person at a time charges fees in a school. Taken before anything is written, so two people saving together wait instead of blocking each other. */
export const lockSchool = (q, schoolId) => q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [schoolId]);

/* Charges one student. wanted is "usual" for what feesFor ticks, or, from someone who may set fees, the exact lines. Left out, nothing is charged.
   Returns what was charged after the discount, or null when nothing was asked for. */
export async function chargeStudent(q, user, studentId, wanted) {
  if (wanted === undefined || wanted === null || wanted === "") return null;
  const schoolId = user.school_id;
  await lockSchool(q, schoolId);
  const s = await one(q, "SELECT id, cls, section, active, admitted_on, discount_percent FROM students WHERE id=$1 AND school_id=$2", [studentId, schoolId]);
  if (!s) throw new ApiError(404, "Student not found.");
  if (!s.active) return null; // an applicant is charged when they are admitted
  const plans = await plansOf(q, schoolId);
  let lines;
  if (wanted === "usual") lines = (await feesFor(q, schoolId, { cls: s.cls, section: s.section, joined: s.admitted_on, student: s.id })).lines.filter((l) => l.tick);
  else {
    if (!can.is(user, "fees")) throw new ApiError(403, "Only the owner can change what a student is charged.");
    if (!Array.isArray(wanted) || wanted.length > 100) throw bad("Send the fees as a list.");
    lines = wanted.map((l) => {
      const parts = whole(l?.parts || 1, "Instalments", { min: 1, max: 12 });
      return { plan_id: whole(l?.plan_id, "Fee", { min: 1 }), period: text(l.period, "Period", { max: 30 }), parts, part: whole(l.part || 1, "Instalment", { min: 1, max: parts }), amount: whole(l.amount, "Amount", { min: 1 }), due: date(l.due, "Due date") };
    });
  }
  const have = new Set((await q("SELECT key FROM dues WHERE student_id=$1", [s.id])).map((d) => d.key));
  const percent = (await discounts(q, schoolId))(s);
  const done = [];
  for (const l of lines) {
    const plan = plans.find((p) => p.id === l.plan_id);
    if (!plan || !reaches(plan, plans)(s)) throw bad("One of these fees is not for this student's class. Choose the class again.");
    if (isCharged(have, plan, l)) continue;
    const discount = Math.floor((l.amount * percent) / 100);
    await write(q, schoolId, s.id, plan, l, discount);
    have.add(keyOf(plan, l));
    done.push({ title: `${plan.name} · ${l.period}`, net: l.amount - discount, due: l.due });
  }
  const total = done.reduce((t, l) => t + l.net, 0);
  if (done.length) await audit(q, user, "fee.charged", "student", s.id, { title: [...new Set(done.map((l) => l.title))].join(", "), amount: total });
  return { count: done.length, total, due: done.map((l) => l.due).sort()[0] || "" };
}

/* Charges a period of one fee to everyone it reaches who does not have it yet. */
export async function chargeClass(q, user, planId, { period, due, parts }) {
  await lockSchool(q, user.school_id);
  const { plans, students } = await load(q, user.school_id, today());
  const plan = plans.find((p) => p.id === planId);
  if (!plan) throw new ApiError(404, "Fee not found.");
  const mine = students.filter(reaches(plan, plans));
  const amounts = split(plan.amount, parts);
  return { ...await chargeEach(q, user, plan, mine, amounts.map((amount, i) => ({ period, part: i + 1, parts, amount, due: addMonths(due, i) }))), students: mine.length };
}
/* Charges the newest period to the students who were missed. A part that is already due is asked for by the date given. */
export async function chargeMissed(q, user, planId, { period, ids, due }) {
  await lockSchool(q, user.school_id);
  const plan = (await planOverview(q, user.school_id)).find((p) => p.id === planId);
  if (!plan) throw new ApiError(404, "Fee not found.");
  if (!plan.last || low(plan.last.period) !== low(period)) throw new ApiError(409, "This fee has been charged again since. Close this and look once more.");
  const { plans, students, dues } = await load(q, user.school_id, today());
  const lines = chargedPeriods(plan, plans, duesOf(students.filter(reaches(plan, plans)), dues))[0].lines.map((l) => ({ ...l, due: l.due > due ? l.due : due }));
  const missing = new Set(plan.last.missing.map((s) => s.id));
  return chargeEach(q, user, plan, students.filter((s) => missing.has(s.id) && ids.includes(s.id)), lines);
}
async function chargeEach(q, user, plan, students, lines) {
  const ids = students.map((s) => s.id);
  const keys = new Map();
  for (const d of ids.length ? await q("SELECT student_id, key FROM dues WHERE student_id = ANY($1::int[])", [ids]) : []) keys.set(d.student_id, (keys.get(d.student_id) || new Set()).add(d.key));
  const percent = await discounts(q, user.school_id);
  const total = lines.reduce((t, l) => t + l.amount, 0);
  const whole_ = { period: lines[0].period, parts: 1 };
  const todo = students.filter((s) => !isCharged(keys.get(s.id) || new Set(), plan, whole_));
  for (const s of todo) {
    const off = split(Math.floor((total * percent(s)) / 100), lines.length);
    for (const [i, l] of lines.entries()) await write(q, user.school_id, s.id, plan, l, off[i]);
  }
  await audit(q, user, "fee.billed", "fee_plan", plan.id, { name: plan.name, period: lines[0].period, instalments: lines.length, billed: todo.length });
  return { billed: todo.length };
}
