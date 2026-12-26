/*
 * Automations: rules a school switches on, run on a schedule and whenever someone uses the app.
 * A rule that is off leaves the work in "Ready for you" for a person to approve, as before.
 * A rule that is on writes the messages by itself. They go out at once only when WhatsApp Business is
 * connected; otherwise they wait in Messages for a tap. Every run is written to the run history.
 */
import { ApiError, today, daysBetween, sha } from "./util.js";
import { can, audit } from "./access.js";
import { compose, rupees, nice } from "./templates.js";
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
/* The time and weekday at the school. */
function clock(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: process.env.SCHOOL_TZ || "Asia/Kolkata", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(now).map((p) => [p.type, p.value]));
  return { time: `${parts.hour}:${parts.minute}`, sunday: parts.weekday === "Sun" };
}

export function createRunner({ db, accounts, save, deliver, link }) {
  const recent = new Map();

  /*
   * Runs every rule that is switched on and due for one school. force skips the time-of-day checks, for the Run now button.
   * The school row is locked for the run, so two runs at once cannot write the same message twice.
   */
  async function run(schoolId, { req, force = false } = {}) {
    const on = today();
    const { time, sunday } = clock();
    const outbox = [];
    if (!(await db.query("SELECT 1 FROM automations WHERE school_id=$1 AND enabled LIMIT 1", [schoolId])).length) return [];
    // Read before the transaction starts: this uses its own connection.
    const active = (await accounts(schoolId)).filter((s) => s.active);
    const results = await db.tx(async (q) => {
      const school = await one(q, "SELECT id, name, lang, attendance_cutoff FROM schools WHERE id=$1 FOR UPDATE", [schoolId]);
      const enabled = new Set((await q("SELECT key FROM automations WHERE school_id=$1 AND enabled", [schoolId])).map((r) => r.key));
      if (!school || !enabled.size) return [];
      const ranToday = new Set((await q("SELECT key FROM automation_runs WHERE school_id=$1 AND day=$2", [schoolId, on])).map((r) => r.key));
      const due = (key, after) => enabled.has(key) && !ranToday.has(key) && (force || !after || time >= after);
      const out = [];
      const log = async (key, count, result) => {
        await q("INSERT INTO automation_runs (school_id, key, day, count, result) VALUES ($1,$2,$3,$4,$5)", [schoolId, key, on, count, result.slice(0, 2000)]);
        out.push({ key, count, result });
      };
      const robot = { school_id: schoolId, id: null, role: "owner" };
      const write = async (m) => outbox.push(await save(q, robot, m));
      const students = async () => active;
      const toParent = (s, kind, extra = {}) => write({ studentId: s.id, kind, recipient: s.parent, phone: s.phone,
        body: compose(kind, school.lang, { parent: s.parent, name: s.name, cls: s.cls, balance: s.overdue, due: s.oldestDue, date: on, school: school.name, link: link(req, `/s/${s.share_token}`), ...extra }) });
      const sentTo = async (kind, since) => new Set((await q("SELECT student_id FROM messages WHERE school_id=$1 AND kind=$2 AND created_at >= $3::date", [schoolId, kind, since])).map((r) => r.student_id));
      const staff = async (roles) => q("SELECT id, name, phone FROM users WHERE school_id=$1 AND active AND role = ANY($2::text[]) ORDER BY id", [schoolId, roles]);
      const toStaff = async (people, kind, body) => {
        for (const p of people.filter((x) => x.phone)) await write({ kind, recipient: p.name, phone: p.phone, body: body(p) });
        const missing = people.filter((x) => !x.phone).map((x) => x.name);
        return { told: people.length - missing.length, note: missing.length ? ` No phone number for: ${[...new Set(missing)].join(", ")}.` : "" };
      };

      // Runs every time: a child marked absent a minute ago should not wait for tomorrow.
      if (enabled.has("absent")) {
        const absent = new Set((await q("SELECT student_id FROM attendance WHERE school_id=$1 AND date=$2 AND status='absent'", [schoolId, on])).map((r) => r.student_id));
        const told = await sentTo("absent", on);
        const list = (await students()).filter((s) => absent.has(s.id) && s.phone && !told.has(s.id));
        for (const s of list) await toParent(s, "absent");
        if (list.length) await log("absent", list.length, `Wrote ${plural(list.length, "message")} to parents of absent children.`);
      }
      if (due("fee_reminder", MORNING)) {
        const reminded = await sentTo("reminder", shift(on, -6));
        const list = (await students()).filter((s) => s.overdue > 0 && s.phone && !reminded.has(s.id));
        for (const s of list) await toParent(s, "reminder");
        await notify(q, schoolId, list.map((s) => s.id), "reminder", "A fee reminder from the school");
        await log("fee_reminder", list.length, list.length ? `Wrote ${plural(list.length, "reminder")} for ${rupees(list.reduce((t, s) => t + s.overdue, 0))} of late fees.` : "No late fee needed a reminder.");
      }
      if (due("fee_due_soon", MORNING)) {
        const reminded = await sentTo("due_soon", shift(on, -6));
        const list = (await students()).filter((s) => s.balance > 0 && !s.overdue && s.oldestDue && daysBetween(on, s.oldestDue) <= 3 && s.phone && !reminded.has(s.id));
        for (const s of list) await toParent(s, "due_soon", { balance: s.balance });
        await log("fee_due_soon", list.length, list.length ? `Wrote ${plural(list.length, "reminder")} for fees due soon.` : "No fee is due in the next 3 days.");
      }
      if (due("attendance_nudge", school.attendance_cutoff || CUTOFF) && (force || !sunday)) {
        const marked = new Set((await q("SELECT student_id FROM attendance WHERE school_id=$1 AND date=$2", [schoolId, on])).map((r) => r.student_id));
        const all = await students();
        const classes = [...new Set(all.map(classOf))];
        const missing = classes.filter((c) => !all.some((s) => classOf(s) === c && marked.has(s.id)));
        if (!marked.size || !missing.length) {
          // Nobody marked anything: most likely a holiday, so nobody is chased.
          await log("attendance_nudge", 0, missing.length ? "No class has marked attendance today, so nobody was nudged. It looks like a holiday." : "Every class has marked attendance.");
        } else {
          const teachers = await q("SELECT u.id, u.name, u.phone, c.cls, c.section FROM teacher_classes c JOIN users u ON u.id = c.user_id WHERE c.school_id=$1 AND u.active", [schoolId]);
          const jobs = new Map();
          const orphans = [];
          for (const c of missing) {
            const sample = all.find((s) => classOf(s) === c);
            const mine = teachers.filter((t) => t.cls === sample.cls && (!t.section || t.section === sample.section));
            if (!mine.length) orphans.push(c);
            for (const t of mine) jobs.set(t.id, { ...t, classes: [...(jobs.get(t.id)?.classes || []), c] });
          }
          const { told, note } = await toStaff([...jobs.values()], "nudge", (t) => `${t.name}, attendance is not marked yet today for Class ${t.classes.join(", ")}. Please mark it in School247.\n${school.name}`);
          await log("attendance_nudge", told, `${plural(missing.length, "class", "classes")} not marked (${missing.join(", ")}). Wrote ${plural(told, "nudge")}.${note}${orphans.length ? ` No class teacher for: ${orphans.join(", ")}.` : ""}`);
        }
      }
      if (due("marks_nudge", MORNING) && !(await one(q, "SELECT 1 FROM automation_runs WHERE school_id=$1 AND key='marks_nudge' AND count > 0 AND day > $2", [schoolId, shift(on, -2)]))) {
        const late = (await pendingMarks(q, robot)).filter((e) => e.missing && e.date <= shift(on, -2));
        const people = await staff(["teacher"]);
        const jobs = new Map();
        for (const e of late) for (const g of e.gaps) for (const id of g.staff) {
          const p = people.find((x) => x.id === id);
          if (p) jobs.set(id, { ...p, lines: [...(jobs.get(id)?.lines || []), `${e.name}, Class ${classOf(e)}: ${g.subject}`] });
        }
        const { told, note } = await toStaff([...jobs.values()], "nudge", (t) => `${t.name}, exam marks are still missing:\n${t.lines.join("\n")}\nPlease enter them in School247.\n${school.name}`);
        await log("marks_nudge", told, late.length ? `${plural(late.length, "exam")} with marks missing. Wrote ${plural(told, "nudge")}.${note}` : "No exam has marks missing for more than 2 days.");
      }
      if (due("enquiry_followup", MORNING)) {
        const rows = await q("UPDATE leads SET follow_up=$1 WHERE school_id=$2 AND status NOT IN ('admitted','lost') AND follow_up='' AND created <= $3 RETURNING child", [on, schoolId, shift(on, -2)]);
        await log("enquiry_followup", rows.length, rows.length ? `Put ${plural(rows.length, "enquiry", "enquiries")} on today's call list: ${rows.slice(0, 6).map((r) => r.child).join(", ")}.` : "No enquiry was waiting without a follow-up.");
      }
      // Once a week, on or after Monday, for the seven days before today.
      const monday = shift(on, -((new Date(on + "T00:00:00Z").getUTCDay() + 6) % 7));
      if (enabled.has("weekly_summary") && (force || time >= MORNING) && !(await one(q, "SELECT 1 FROM automation_runs WHERE school_id=$1 AND key='weekly_summary' AND day >= $2", [schoolId, monday]))) {
        const [from, to] = [shift(on, -7), shift(on, -1)];
        const days = await one(q, "SELECT count(*)::int AS n, count(*) FILTER (WHERE present)::int AS present FROM attendance WHERE school_id=$1 AND date >= $2 AND date <= $3", [schoolId, from, to]);
        const money = await one(q, "SELECT COALESCE(sum(amount), 0)::int AS total FROM payments WHERE school_id=$1 AND date >= $2 AND date <= $3 AND cancelled_reason IS NULL", [schoolId, from, to]);
        const leads = await one(q, "SELECT count(*)::int AS n FROM leads WHERE school_id=$1 AND created >= $2 AND created <= $3", [schoolId, from, to]);
        const leave = await one(q, "SELECT count(*)::int AS n FROM leave_requests WHERE school_id=$1 AND status='pending'", [schoolId]);
        const all = await students();
        const owing = all.filter((s) => s.overdue > 0);
        const body = [`${school.name}: week of ${nice(from)} to ${nice(to)}`,
          `Students: ${all.length}`,
          `Attendance: ${days.n ? `${Math.round((days.present / days.n) * 100)}% present` : "not recorded"}`,
          `Fees received: ${rupees(money.total)}`,
          `Fees overdue now: ${rupees(owing.reduce((t, s) => t + s.overdue, 0))} from ${plural(owing.length, "student")}`,
          `New admission enquiries: ${leads.n}`,
          `Leave requests waiting: ${leave.n}`].join("\n");
        const { told, note } = await toStaff(await staff(["owner", "principal"]), "summary", () => body);
        await log("weekly_summary", told, `${body}${note ? `\n${note.trim()}` : ""}`);
      }
      return out;
    });
    for (const m of outbox) await deliver(m);
    return results;
  }

  /* Called on everyday use of the app. At most once every five minutes for a school, and never allowed to break the page. */
  async function nudge(req) {
    const id = req.user.school_id;
    if (Date.now() - (recent.get(id) || 0) < 5 * 60000) return;
    recent.set(id, Date.now());
    try { await run(id, { req }); } catch (err) { console.error("Automations failed:", err.message); }
  }
  return { run, nudge, forget: (id) => recent.delete(id) };
}

export function automationRoutes(app, api, { db, runner, sender, env }) {
  /* For the scheduler. Vercel Cron sends the secret; without one set, this stays closed. */
  app.get("/api/cron/automations", async (req, res) => {
    const secret = env.CRON_SECRET?.trim();
    if (!secret || sha(req.get("authorization") || "") !== sha(`Bearer ${secret}`)) throw new ApiError(401, "Not allowed.");
    const schools = await db.query("SELECT DISTINCT school_id FROM automations WHERE enabled");
    let ran = 0;
    for (const s of schools) {
      try { ran += (await runner.run(s.school_id, { req })).length; } catch (err) { console.error(`Automations failed for school ${s.school_id}:`, err.message); }
    }
    res.json({ ok: true, schools: schools.length, ran });
  });

  api.get("/automations", can("message"), async (req, res) => {
    const school = req.user.school_id;
    const enabled = new Set((await db.query("SELECT key FROM automations WHERE school_id=$1 AND enabled", [school])).map((r) => r.key));
    const runs = await db.query("SELECT id, key, ran_at, count, result FROM automation_runs WHERE school_id=$1 ORDER BY id DESC LIMIT 300", [school]);
    const cutoff = (await db.query("SELECT attendance_cutoff FROM schools WHERE id=$1", [school]))[0].attendance_cutoff || CUTOFF;
    res.json({
      list: AUTOMATIONS.map((a) => ({ ...a, when: a.key === "attendance_nudge" ? `A class has no attendance by ${cutoff}` : a.when, enabled: enabled.has(a.key), last: runs.find((r) => r.key === a.key) || null })),
      // Runs that found nothing to do are kept out of the history, except the weekly summary, which is itself the result.
      history: runs.filter((r) => r.count > 0 || r.key === "weekly_summary").slice(0, 40),
      sending: sender.mode, scheduled: Boolean(env.CRON_SECRET?.trim()),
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
