/*
 * What is waiting for the office today, worked out from the school's own records.
 * Nothing here changes or sends anything; the screen offers the actions.
 */
import { allowed } from "./access.js";
import { pendingMarks } from "./academics.js";
import { today } from "./util.js";

const REMIND_EVERY_DAYS = 7;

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
  };
}

export function todayRoutes(api, { db, accounts }) {
  api.get("/today", async (req, res) => res.json(await todayList(db, accounts, req.user)));
}
