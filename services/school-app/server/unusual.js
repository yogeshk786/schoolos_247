/*
 * Things that look out of the ordinary, for the owner and principal: a child away for days, a class far below
 * its usual attendance, fees coming in much slower than last month, and a run of cancelled receipts or waivers.
 * These are plain rules over the school's own records. Nothing is changed or sent; a person decides what to do.
 */
import { rupees } from "./templates.js";

const IN_A_ROW = 3; // absences in a row before a child is listed
const DROP = 20; // points below a class's usual attendance
const shift = (day, by) => new Date(Date.parse(day + "T00:00:00Z") + by * 864e5).toISOString().slice(0, 10);
const classOf = (s) => s.cls + (s.section ? `-${s.section}` : "");
const plural = (n, word, many = word + "s") => `${n} ${n === 1 ? word : many}`;

export async function unusual(db, schoolId, on) {
  const out = [];
  const students = await db.query("SELECT id, name, cls, section FROM students WHERE school_id=$1 AND active", [schoolId]);
  const byId = new Map(students.map((s) => [s.id, s]));
  const marks = await db.query("SELECT student_id, date, status FROM attendance WHERE school_id=$1 AND date >= $2 AND date <= $3 ORDER BY date DESC", [schoolId, shift(on, -45), on]);

  // 1. Absent on each of their last school days. Only counted if the latest of those days is recent.
  const runs = new Map();
  const ended = new Set();
  for (const m of marks) {
    if (!byId.has(m.student_id) || ended.has(m.student_id)) continue;
    const run = runs.get(m.student_id) || { days: 0, last: m.date };
    if (m.status === "absent") runs.set(m.student_id, { ...run, days: run.days + 1 });
    else ended.add(m.student_id);
  }
  for (const [id, run] of [...runs].filter(([, r]) => r.days >= IN_A_ROW && r.last >= shift(on, -4)).sort((a, b) => b[1].days - a[1].days).slice(0, 8)) {
    const s = byId.get(id);
    out.push({ kind: "absent_run", page: "Students", sub: String(id), text: `${s.name} (Class ${classOf(s)}) has been absent ${run.days} school days in a row.` });
  }

  // 2. A class far below its own usual attendance today.
  const perClass = new Map();
  for (const m of marks) {
    const s = byId.get(m.student_id);
    if (!s || m.status === "excused") continue;
    const c = perClass.get(classOf(s)) || { today: [0, 0], before: [0, 0] };
    const slot = m.date === on ? c.today : c.before;
    slot[0] += m.status === "absent" ? 0 : 1;
    slot[1] += 1;
    perClass.set(classOf(s), c);
  }
  for (const [cls, c] of perClass) {
    if (c.today[1] < 5 || c.before[1] < 20) continue;
    const now = Math.round((c.today[0] * 100) / c.today[1]), usual = Math.round((c.before[0] * 100) / c.before[1]);
    if (usual - now >= DROP) out.push({ kind: "class_drop", page: "Attendance", sub: cls, text: `Class ${cls} is at ${now}% today. It is usually ${usual}%.` });
  }

  // 3. Fees coming in much slower than by the same day last month.
  const dayOfMonth = Number(on.slice(8));
  if (dayOfMonth >= 10) {
    const start = `${on.slice(0, 8)}01`;
    const before = shift(start, -1); // the last day of last month
    const sameDay = `${before.slice(0, 8)}${String(Math.min(dayOfMonth, Number(before.slice(8)))).padStart(2, "0")}`;
    const sum = async (from, to) => (await db.query("SELECT COALESCE(sum(amount), 0)::int AS n FROM payments WHERE school_id=$1 AND date >= $2 AND date <= $3 AND cancelled_reason IS NULL", [schoolId, from, to]))[0].n;
    const [now, then] = [await sum(start, on), await sum(`${before.slice(0, 8)}01`, sameDay)];
    if (then >= 10000 && now < then / 2) out.push({ kind: "collection_slow", page: "Pending fees", text: `${rupees(now)} has come in so far this month. By this day last month it was ${rupees(then)}.` });
  }

  // 4. A run of cancelled receipts or waivers in the last week.
  const cancelled = (await db.query("SELECT count(*)::int AS n FROM audit_events WHERE school_id=$1 AND action='payment.cancelled' AND created_at > now() - interval '7 days'", [schoolId]))[0].n;
  if (cancelled >= 3) out.push({ kind: "cancelled", page: "Activity", text: `${plural(cancelled, "receipt")} were cancelled in the last 7 days.` });
  const waived = (await db.query("SELECT count(*)::int AS n, COALESCE(sum(amount), 0)::int AS total FROM adjustments WHERE school_id=$1 AND kind='waiver' AND created_at > now() - interval '7 days'", [schoolId]))[0];
  if (waived.n >= 3) out.push({ kind: "waivers", page: "Activity", text: `${plural(waived.n, "fee waiver")} in the last 7 days, ${rupees(waived.total)} in all.` });
  return out;
}
