/*
 * Automations: rules a school switches on, run on a schedule and whenever someone uses the app.
 * A rule that is off leaves the work in "Ready for you" for a person to approve, as before.
 * A rule that is on writes the messages by itself and hands them to the sending queue (outbox.js).
 * Each rule runs on its own: one that fails is recorded and tried again, and does not stop the others.
 */
import { ApiError, clock, today, daysBetween, sha } from "./util.js";
import { can, audit } from "./access.js";
import { compose, variables, rupees, nice } from "./templates.js";
import { notify } from "./notify.js";
import { pendingMarks } from "./academics.js";

export const AUTOMATIONS = [
  { key: "absent", icon: "Messages", title: "Tell parents when a child is absent", when: "A child is marked absent", does: "Writes a message to the parent" },
  { key: "fee_reminder", icon: "Pending fees", title: "Remind parents about late fees", when: "A fee is overdue", does: "Writes a reminder, at most once a week for each child" },
  { key: "fee_due_soon", icon: "Fee structure", title: "Remind parents before a fee is due", when: "A fee is due within 3 days", does: "Writes one reminder" },
  { key: "attendance_nudge", icon: "Attendance", title: "Chase attendance that is not marked", when: "A class has no attendance after the closing time", does: "Writes a nudge to the class teacher" },
  { key: "marks_nudge", icon: "Exams", title: "Chase missing exam marks", when: "Marks are still missing 2 days after an exam", does: "Writes a nudge to the teacher, every 2 days" },
  { key: "enquiry_followup", icon: "Admissions", title: "Never forget an admission enquiry", when: "An enquiry has had no follow-up for 2 days", does: "Puts it on today's call list" },
  { key: "weekly_summary", icon: "Reports", title: "Weekly summary", when: "Every Monday morning", does: "Writes a summary for the owner and principal" },
];
const KEYS = AUTOMATIONS.map((a) => a.key);
const MORNING = "09:00";
const CUTOFF = "11:00";

const one = async (q, sql, params) => (await q(sql, params))[0];
const classOf = (s) => s.cls + (s.section ? `-${s.section}` : "");
const plural = (n, word, many = word + "s") => `${n} ${n === 1 ? word : many}`;
const shift = (day, by) => new Date(Date.parse(day + "T00:00:00Z") + by * 864e5).toISOString().slice(0, 10);

/*
 * One function for each rule. It gets everything it needs in c and returns { count, result } to be written to the
 * history, or nothing when the rule is not due. A rule that runs once a day returns even when it found nothing to do.
 */
const RULES = {
  // Not held to once a day: a child marked absent a minute ago should not wait for tomorrow.
  async absent(c) {
    const absent = new Set((await c.q("SELECT student_id FROM attendance WHERE school_id=$1 AND date=$2 AND status='absent'", [c.id, c.on])).map((r) => r.student_id));
    const told = await c.sentTo("absent", c.on);
    const list = c.students.filter((s) => absent.has(s.id) && c.reach(s) && !told.has(s.id));
    for (const s of list) await c.toParent(s, "absent");
    return list.length ? { count: list.length, result: `Wrote ${plural(list.length, "message")} to parents of absent children.` } : null;
  },
  async fee_reminder(c) {
    if (!c.daily(MORNING)) return null;
    const reminded = await c.sentTo("reminder", shift(c.on, -6));
    const list = c.students.filter((s) => s.overdue > 0 && c.reach(s) && !reminded.has(s.id));
    for (const s of list) await c.toParent(s, "reminder");
    await notify(c.q, c.id, list.map((s) => s.id), "reminder", "A fee reminder from the school");
    return { count: list.length, result: list.length ? `Wrote ${plural(list.length, "reminder")} for ${rupees(list.reduce((t, s) => t + s.overdue, 0))} of late fees.` : "No late fee needed a reminder." };
  },
  async fee_due_soon(c) {
    if (!c.daily(MORNING)) return null;
    const reminded = await c.sentTo("due_soon", shift(c.on, -6));
    const list = c.students.filter((s) => s.balance > 0 && !s.overdue && s.oldestDue && daysBetween(c.on, s.oldestDue) <= 3 && c.reach(s) && !reminded.has(s.id));
    for (const s of list) await c.toParent(s, "due_soon", { balance: s.balance });
    return { count: list.length, result: list.length ? `Wrote ${plural(list.length, "reminder")} for fees due soon.` : "No fee is due in the next 3 days." };
  },
  async attendance_nudge(c) {
    if (!c.daily(c.school.attendance_cutoff || CUTOFF) || (c.sunday && !c.force)) return null;
    const marked = new Set((await c.q("SELECT student_id FROM attendance WHERE school_id=$1 AND date=$2", [c.id, c.on])).map((r) => r.student_id));
    const classes = [...new Set(c.students.map(classOf))];
    const missing = classes.filter((k) => !c.students.some((s) => classOf(s) === k && marked.has(s.id)));
    // Nobody marked anything: most likely a holiday, so nobody is chased.
    if (!marked.size && missing.length) return { count: 0, result: "No class has marked attendance today, so nobody was nudged. It looks like a holiday." };
    if (!missing.length) return { count: 0, result: "Every class has marked attendance." };
    const teachers = await c.q("SELECT u.id, u.name, u.phone, u.email, c.cls, c.section FROM teacher_classes c JOIN users u ON u.id = c.user_id WHERE c.school_id=$1 AND u.active", [c.id]);
    const jobs = new Map();
    const orphans = [];
    for (const k of missing) {
      const sample = c.students.find((s) => classOf(s) === k);
      const mine = teachers.filter((t) => t.cls === sample.cls && (!t.section || t.section === sample.section));
      if (!mine.length) orphans.push(k);
      for (const t of mine) jobs.set(t.id, { ...t, classes: [...(jobs.get(t.id)?.classes || []), k] });
    }
    const { told, note } = await c.toStaff([...jobs.values()], (t) => `${t.name}, attendance is not marked yet today for Class ${t.classes.join(", ")}. Please mark it in School247.\n${c.school.name}`);
    return { count: told, result: `${plural(missing.length, "class", "classes")} not marked (${missing.join(", ")}). Wrote ${plural(told, "nudge")}.${note}${orphans.length ? ` No class teacher for: ${orphans.join(", ")}.` : ""}` };
  },
  async marks_nudge(c) {
    if (!c.daily(MORNING)) return null;
    if (await one(c.q, "SELECT 1 FROM automation_runs WHERE school_id=$1 AND key='marks_nudge' AND count > 0 AND day > $2", [c.id, shift(c.on, -2)])) return null;
    const late = (await pendingMarks(c.q, c.robot)).filter((e) => e.missing && e.date <= shift(c.on, -2));
    const people = await c.staff(["teacher"]);
    const jobs = new Map();
    for (const e of late) for (const g of e.gaps) for (const id of g.staff) {
      const p = people.find((x) => x.id === id);
      if (p) jobs.set(id, { ...p, lines: [...(jobs.get(id)?.lines || []), `${e.name}, Class ${classOf(e)}: ${g.subject}`] });
    }
    const { told, note } = await c.toStaff([...jobs.values()], (t) => `${t.name}, exam marks are still missing:\n${t.lines.join("\n")}\nPlease enter them in School247.\n${c.school.name}`);
    return { count: told, result: late.length ? `${plural(late.length, "exam")} with marks missing. Wrote ${plural(told, "nudge")}.${note}` : "No exam has marks missing for more than 2 days." };
  },
  async enquiry_followup(c) {
    if (!c.daily(MORNING)) return null;
    const rows = await c.q("UPDATE leads SET follow_up=$1 WHERE school_id=$2 AND status NOT IN ('admitted','lost') AND follow_up='' AND created <= $3 RETURNING child", [c.on, c.id, shift(c.on, -2)]);
    return { count: rows.length, result: rows.length ? `Put ${plural(rows.length, "enquiry", "enquiries")} on today's call list: ${rows.slice(0, 6).map((r) => r.child).join(", ")}.` : "No enquiry was waiting without a follow-up." };
  },
  // Once a week, on or after Monday, for the seven days before today.
  async weekly_summary(c) {
    const monday = shift(c.on, -((new Date(c.on + "T00:00:00Z").getUTCDay() + 6) % 7));
    if ((!c.force && c.time < MORNING) || await one(c.q, "SELECT 1 FROM automation_runs WHERE school_id=$1 AND key='weekly_summary' AND NOT failed AND day >= $2", [c.id, monday])) return null;
    const [from, to] = [shift(c.on, -7), shift(c.on, -1)];
    const days = await one(c.q, "SELECT count(*)::int AS n, count(*) FILTER (WHERE present)::int AS present FROM attendance WHERE school_id=$1 AND date >= $2 AND date <= $3", [c.id, from, to]);
    const money = await one(c.q, "SELECT COALESCE(sum(amount), 0)::int AS total FROM payments WHERE school_id=$1 AND date >= $2 AND date <= $3 AND cancelled_reason IS NULL", [c.id, from, to]);
    const leads = await one(c.q, "SELECT count(*)::int AS n FROM leads WHERE school_id=$1 AND created >= $2 AND created <= $3", [c.id, from, to]);
    const leave = await one(c.q, "SELECT count(*)::int AS n FROM leave_requests WHERE school_id=$1 AND status='pending'", [c.id]);
    const owing = c.students.filter((s) => s.overdue > 0);
    const body = [`${c.school.name}: week of ${nice(from)} to ${nice(to)}`,
      `Students: ${c.students.length}`,
      `Attendance: ${days.n ? `${Math.round((days.present / days.n) * 100)}% present` : "not recorded"}`,
      `Fees received: ${rupees(money.total)}`,
      `Fees overdue now: ${rupees(owing.reduce((t, s) => t + s.overdue, 0))} from ${plural(owing.length, "student")}`,
      `New admission enquiries: ${leads.n}`,
      `Leave requests waiting: ${leave.n}`].join("\n");
    const { told, note } = await c.toStaff(await c.staff(["owner", "principal"]), () => body, "summary");
    return { count: told, result: `${body}${note ? `\n${note.trim()}` : ""}` };
  },
};

export function createRunner({ db, accounts, save, outbox, channels, link, live }) {
  const recent = new Map();

  /* Runs every rule that is switched on and due for one school. force skips the time-of-day checks, for the Run now button. */
  async function run(schoolId, { req, force = false } = {}) {
    const on = today();
    const { time, sunday } = clock();
    const enabled = new Set((await db.query("SELECT key FROM automations WHERE school_id=$1 AND enabled", [schoolId])).map((r) => r.key));
    if (!enabled.size) return [];
    // Read before any transaction starts: this uses its own connection.
    const students = (await accounts(schoolId)).filter((s) => s.active);
    const robot = { school_id: schoolId, id: null, role: "owner" };
    // A person can be written to if they have a phone number, or an email address once the school has email connected.
    const mail = Boolean((await channels.forSchool(schoolId)).email);
    const reach = (p) => Boolean(p.phone || (mail && p.email));
    const written = [];
    const results = [];

    for (const key of KEYS.filter((k) => enabled.has(k))) {
      try {
        const done = await db.tx(async (q) => {
          // The school row is locked for the rule, so two runs at once cannot write the same message twice.
          const school = await one(q, "SELECT id, name, lang, attendance_cutoff FROM schools WHERE id=$1 FOR UPDATE", [schoolId]);
          const ranToday = Boolean(await one(q, "SELECT 1 FROM automation_runs WHERE school_id=$1 AND key=$2 AND day=$3 AND NOT failed", [schoolId, key, on]));
          const batch = [];
          const write = async (m) => batch.push(await save(q, robot, m));
          const outcome = await RULES[key]({
            q, id: schoolId, school, on, time, sunday, force, students, robot, reach,
            daily: (after) => !ranToday && (force || time >= after),
            sentTo: async (kind, since) => new Set((await q(`SELECT student_id FROM messages WHERE school_id=$1 AND kind=$2 AND (created_at AT TIME ZONE '${process.env.SCHOOL_TZ || "Asia/Kolkata"}')::date >= $3::date`, [schoolId, kind, since])).map((r) => r.student_id)),
            toParent: (s, kind, extra = {}) => {
              const v = { parent: s.parent, name: s.name, cls: s.cls, balance: s.overdue, due: s.oldestDue, date: on, school: school.name, link: link(req, `/s/${s.share_token}`), ...extra };
              return write({ studentId: s.id, kind, recipient: s.parent, phone: s.phone, email: s.email, body: compose(kind, school.lang, v), vars: variables(kind === "absent" ? { ...v, due: undefined } : v) });
            },
            staff: (roles) => q("SELECT id, name, phone, email FROM users WHERE school_id=$1 AND active AND role = ANY($2::text[]) ORDER BY id", [schoolId, roles]),
            toStaff: async (people, body, kind = "nudge") => {
              for (const p of people.filter(reach)) await write({ kind, recipient: p.name, phone: p.phone, email: p.email, body: body(p), vars: { name: p.name, text: body(p), school: school.name } });
              const missing = [...new Set(people.filter((x) => !reach(x)).map((x) => x.name))];
              return { told: people.filter(reach).length, note: missing.length ? ` No phone number for: ${missing.join(", ")}.` : "" };
            },
          });
          if (!outcome) return null;
          await q("INSERT INTO automation_runs (school_id, key, day, count, result) VALUES ($1,$2,$3,$4,$5)", [schoolId, key, on, outcome.count, outcome.result.slice(0, 2000)]);
          return { ...outcome, batch };
        });
        if (done) { written.push(...done.batch); results.push({ key, count: done.count, result: done.result }); }
      } catch (err) {
        // Whatever the rule wrote is undone with its transaction. The failure is noted once a day and the rule is tried again on the next run.
        console.error(`Automation ${key} failed for school ${schoolId}:`, err.message);
        if (!(await db.query("SELECT 1 FROM automation_runs WHERE school_id=$1 AND key=$2 AND day=$3 AND failed", [schoolId, key, on])).length) {
          await db.query("INSERT INTO automation_runs (school_id, key, day, count, result, failed) VALUES ($1,$2,$3,0,$4,TRUE)", [schoolId, key, on, "This stopped with an error before it finished, so nothing was written. It will be tried again on the next run."]);
        }
        results.push({ key, count: 0, result: "Stopped with an error.", failed: true });
      }
    }
    await outbox.push(written);
    await outbox.drain({ schoolId, budget: 3000 });
    // Open screens show what was just written. A run that did nothing changes nothing.
    if (results.length) await live?.bump(schoolId);
    return results;
  }

  /* Called on everyday use of the app. At most once every five minutes for a school, and never allowed to break the page. */
  async function nudge(req) {
    const id = req.user.school_id;
    if (req.user.support) return; // someone from School247 looking in does not set a school's automations off
    if (Date.now() - (recent.get(id) || 0) < 5 * 60000) return;
    recent.set(id, Date.now());
    try { await run(id, { req }); } catch (err) { console.error("Automations failed:", err.message); }
  }
  return { run, nudge, forget: (id) => recent.delete(id) };
}

export function automationRoutes(app, api, { db, runner, outbox, env }) {
  /* For the scheduler. Vercel Cron sends the secret; without one set, this stays closed. */
  app.get("/api/cron/automations", async (req, res) => {
    const secret = env.CRON_SECRET?.trim();
    if (!secret || sha(req.get("authorization") || "") !== sha(`Bearer ${secret}`)) throw new ApiError(401, "Not allowed.");
    const started = Date.now();
    const schools = await db.query("SELECT DISTINCT a.school_id FROM automations a JOIN schools s ON s.id = a.school_id WHERE a.enabled AND s.suspended_at IS NULL");
    let ran = 0;
    for (const s of schools) {
      try { ran += (await runner.run(s.school_id, { req })).length; } catch (err) { console.error(`Automations failed for school ${s.school_id}:`, err.message); }
    }
    // Then send whatever is waiting, for every school, in the time that is left of the minute.
    const sending = await outbox.drain({ budget: Math.max(0, 45000 - (Date.now() - started)), limit: 2000 });
    const result = { schools: schools.length, ran, ...sending };
    // So School247 can see that the timer is really firing, without opening the host's logs.
    await db.query("INSERT INTO platform_notes (key, value, at) VALUES ('timer', $1, now()) ON CONFLICT (key) DO UPDATE SET value=excluded.value, at=now()", [JSON.stringify(result)]);
    res.json({ ok: true, ...result });
  });

  api.get("/automations", can("message"), async (req, res) => {
    const school = req.user.school_id;
    const enabled = new Set((await db.query("SELECT key FROM automations WHERE school_id=$1 AND enabled", [school])).map((r) => r.key));
    const runs = await db.query("SELECT id, key, ran_at, count, result, failed FROM automation_runs WHERE school_id=$1 ORDER BY id DESC LIMIT 300", [school]);
    const cutoff = (await db.query("SELECT attendance_cutoff FROM schools WHERE id=$1", [school]))[0].attendance_cutoff || CUTOFF;
    res.json({
      list: AUTOMATIONS.map((a) => ({ ...a, when: a.key === "attendance_nudge" ? `A class has no attendance by ${cutoff}` : a.when, enabled: enabled.has(a.key), last: runs.find((r) => r.key === a.key) || null })),
      // Runs that found nothing to do are kept out of the history, except failures and the weekly summary, which is itself the result.
      history: runs.filter((r) => r.count > 0 || r.failed || r.key === "weekly_summary").slice(0, 40),
      pipeline: await outbox.stats(school), scheduled: Boolean(env.CRON_SECRET?.trim()),
    });
  });
  api.put("/automations/:key", can("message"), async (req, res) => {
    const key = req.params.key;
    if (!KEYS.includes(key) || typeof req.body.enabled !== "boolean") throw new ApiError(400, "Unknown automation.");
    await db.query(`INSERT INTO automations (school_id, key, enabled) VALUES ($1,$2,$3) ON CONFLICT (school_id, key) DO UPDATE SET enabled=excluded.enabled`, [req.user.school_id, key, req.body.enabled]);
    await audit(db.query, req.user, "automation.changed", "automation", null, { key, on: req.body.enabled });
    runner.forget(req.user.school_id);
    res.json({ ok: true });
  });
  api.post("/automations/run", can("message"), async (req, res) => res.json({ results: await runner.run(req.user.school_id, { req, force: true }) }));
}
