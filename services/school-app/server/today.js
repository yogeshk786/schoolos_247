/*
 * What is waiting for the office today, worked out from the school's own records.
 * Nothing here changes or sends anything; the screen offers the actions.
 */
import { allowed } from "./access.js";
import { pendingMarks } from "./academics.js";
import { today } from "./util.js";
import { unusual } from "./unusual.js";
import { waiting } from "./threads.js";

const REMIND_EVERY_DAYS = 7;

/*
 * School days in a row with attendance saved (a teacher's own, for a teacher). Sundays do not break it,
 * and neither does today while it is still unmarked.
 */
export async function streak(db, user) {
  const mine = user.role === "teacher";
  const day = new Date(today() + "T00:00:00Z");
  const iso = () => day.toISOString().slice(0, 10);
  const back = () => day.setUTCDate(day.getUTCDate() - 1);
  const from = new Date(day.getTime() - 120 * 864e5).toISOString().slice(0, 10);
  const rows = await db.query(`SELECT DISTINCT date FROM attendance WHERE school_id=$1 AND date >= $2 ${mine ? "AND marked_by=$3" : ""}`, mine ? [user.school_id, from, user.id] : [user.school_id, from]);
  const saved = new Set(rows.map((r) => r.date));
  if (!saved.has(iso())) back();
  let days = 0;
  for (let i = 0; i < 120; i++, back()) {
    if (saved.has(iso())) days++;
    else if (day.getUTCDay() !== 0) break;
  }
  return days;
}

export async function todayList(db, accounts, user) {
  const school = user.school_id;
  const on = today();
  const can = allowed(user.role);
  const students = (await accounts(school)).filter((s) => s.active);

  const reminded = new Set((await db.query(`SELECT student_id FROM messages WHERE school_id=$1 AND kind='reminder' AND created_at > now() - interval '${REMIND_EVERY_DAYS} days'`, [school])).map((r) => r.student_id));
  const overdue = students.filter((s) => s.overdue > 0);
  const toRemind = overdue.filter((s) => s.phone && !reminded.has(s.id));

  const marks = await db.query("SELECT student_id, status FROM attendance WHERE school_id=$1 AND date=$2", [school, on]);
  const marked = new Set(marks.map((m) => m.student_id));
  const told = new Set((await db.query("SELECT student_id FROM messages WHERE school_id=$1 AND kind='absent' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = $2::date", [school, on])).map((r) => r.student_id));
  const absent = new Set(marks.filter((m) => m.status === "absent").map((m) => m.student_id));
  const toTell = students.filter((s) => absent.has(s.id) && s.phone && !told.has(s.id));
  const unmarked = [...new Set(students.filter((s) => !marked.has(s.id)).map((s) => s.cls + (s.section ? `-${s.section}` : "")))];

  const leave = await db.query(`SELECT r.id, s.name, s.cls, s.section, r.from_date, r.to_date, r.reason FROM leave_requests r JOIN students s ON s.id = r.student_id
    WHERE r.school_id=$1 AND r.status='pending' ORDER BY r.from_date, r.id LIMIT 20`, [school]);
  const calls = await db.query("SELECT id, child, parent FROM leads WHERE school_id=$1 AND follow_up <> '' AND follow_up <= $2 AND status NOT IN ('admitted','lost') ORDER BY follow_up, id LIMIT 20", [school, on]);

  return {
    overdue: { count: overdue.length, amount: overdue.reduce((t, s) => t + s.overdue, 0), remind: can.message ? toRemind.map((s) => s.id) : [] },
    absent: { count: absent.size, tell: can.message ? toTell.map((s) => s.id) : [] },
    unmarked,
    leave: can.leave ? leave : [],
    calls,
    exams: can.academics ? await pendingMarks(db.query, user) : [],
    students: students.length,
    // Out-of-the-ordinary things, for the owner and principal only.
    unusual: can.audit ? await unusual(db, school, on) : [],
    trouble: can.message ? {
      messages: (await db.query("SELECT count(*)::int AS n FROM messages WHERE school_id=$1 AND status='failed' AND created_at > now() - interval '3 days'", [school]))[0].n,
      // A failure that a later run the same day put right is no longer trouble.
      runs: (await db.query(`SELECT count(*)::int AS n FROM automation_runs r WHERE r.school_id=$1 AND r.day=$2 AND r.failed
        AND NOT EXISTS (SELECT 1 FROM automation_runs later WHERE later.school_id=r.school_id AND later.key=r.key AND later.day=r.day AND NOT later.failed AND later.id > r.id)`, [school, on]))[0].n,
    } : { messages: 0, runs: 0 },
    classes: new Set(students.map((s) => s.cls + (s.section ? `-${s.section}` : ""))).size,
    streak: await streak(db, user),
    month: (await db.query("SELECT COALESCE(sum(amount), 0)::int AS total FROM payments WHERE school_id=$1 AND date >= $2 AND cancelled_reason IS NULL", [school, on.slice(0, 8) + "01"]))[0].total,
    marked: marks.length,
    present: marks.filter((m) => m.status === "present" || m.status === "late").length,
    collected: (await db.query("SELECT COALESCE(sum(amount), 0)::int AS total FROM payments WHERE school_id=$1 AND date=$2 AND cancelled_reason IS NULL", [school, on]))[0].total,
  };
}

export function todayRoutes(api, { db, accounts, before, allowance }) {
  api.get("/streak", async (req, res) => res.json({ days: await streak(db, req.user) }));
  // Opening the home screen also runs any automation that is due, so the list below is already up to date.
  api.get("/today", async (req, res) => {
    await before?.(req);
    const list = await todayList(db, accounts, req.user);
    list.threads = await waiting(db.query, req.user); // parents waiting for an answer
    // Said on Home when the month's messages on School247's number are used up, because new ones then wait for a tap.
    const left = allowed(req.user.role).message ? await allowance?.(req.user.school_id) : null;
    list.trouble.allowance = left && left.left <= 0 ? left.resets : "";
    res.json(list);
  });
}
