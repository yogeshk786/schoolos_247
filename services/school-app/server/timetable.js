/* The timetable: the school's periods through the day, and the subject and teacher each class has in each one.
   One box is saved at a time, so there is never a half-finished timetable, and a teacher cannot be put in two rooms at once. */
import { ApiError, bad, text, whole } from "./util.js";
import { can, audit } from "./access.js";

const one = async (q, sql, params) => (await q(sql, params))[0];
export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/* Shown until a school sets its own: eight 40-minute periods from 8:00, with a break after the fourth. */
const STANDARD = [["1", "08:00", "08:40"], ["2", "08:40", "09:20"], ["3", "09:20", "10:00"], ["4", "10:00", "10:40"], ["Break", "10:40", "11:00", true],
  ["5", "11:00", "11:40"], ["6", "11:40", "12:20"], ["7", "12:20", "13:00"], ["8", "13:00", "13:40"]]
  .map(([label, starts, ends, is_break = false], i) => ({ slot: i + 1, label, starts, ends, is_break }));

export async function periodsOf(q, schoolId) {
  const rows = await q("SELECT slot, label, starts, ends, is_break FROM periods WHERE school_id=$1 ORDER BY slot", [schoolId]);
  return rows.length ? { periods: rows, standard: false } : { periods: STANDARD, standard: true };
}
const cellsOf = (q, schoolId, where, params) => q(`SELECT t.cls, t.section, t.day, t.period, t.subject, t.user_id, u.name AS teacher FROM timetable t
  LEFT JOIN users u ON u.id = t.user_id WHERE t.school_id=$1 AND ${where} ORDER BY t.day, t.period, t.cls, t.section`, [schoolId, ...params]);

/* A class's week, for the parent app and the class page. */
export async function weekOf(q, schoolId, cls, section) {
  const { periods } = await periodsOf(q, schoolId);
  const cells = await cellsOf(q, schoolId, "t.cls=$2 AND t.section=$3", [cls, section || ""]);
  return { periods, cells: cells.map(({ day, period, subject, teacher }) => ({ day, period, subject, teacher })) };
}

export function timetableRoutes(api, { db }) {
  /* One class's week, with the lists needed to fill it in. */
  api.get("/timetable", async (req, res) => {
    const school = req.user.school_id;
    const cls = text(req.query.cls, "Class", { max: 12 });
    const section = text(req.query.section, "Section", { required: false, max: 12 });
    res.json({
      ...(await periodsOf(db.query, school)), days: DAYS,
      cells: await cellsOf(db.query, school, "t.cls=$2 AND t.section=$3", [cls, section]),
      teachers: await db.query("SELECT id, name FROM users WHERE school_id=$1 AND active AND role IN ('teacher','principal') ORDER BY name", [school]),
      subjects: (await db.query("SELECT name FROM subjects WHERE school_id=$1 ORDER BY name", [school])).map((s) => s.name),
    });
  });
  /* A teacher's own week: every class they are down to teach. */
  api.get("/timetable/mine", async (req, res) => {
    res.json({ ...(await periodsOf(db.query, req.user.school_id)), days: DAYS, cells: await cellsOf(db.query, req.user.school_id, "t.user_id=$2", [req.user.id]) });
  });

  /* The school's periods, top to bottom. Taking periods off the end removes what was written in them. */
  api.put("/timetable/periods", can("structure"), async (req, res) => {
    const list = Array.isArray(req.body.periods) ? req.body.periods : [];
    if (!list.length || list.length > 14) throw bad("Give between 1 and 14 periods.");
    const rows = list.map((p, i) => {
      const starts = text(p.starts, "Start time", { required: false, max: 5 });
      const ends = text(p.ends, "End time", { required: false, max: 5 });
      if ((starts && !TIME.test(starts)) || (ends && !TIME.test(ends))) throw bad("Times look like 08:40.");
      if (starts && ends && ends <= starts) throw bad(`Period ${i + 1} ends before it starts.`);
      return [i + 1, text(p.label, "Period name", { max: 20 }), starts, ends, Boolean(p.is_break)];
    });
    await db.tx(async (q) => {
      for (const r of rows) {
        await q(`INSERT INTO periods (school_id, slot, label, starts, ends, is_break) VALUES ($1,$2,$3,$4,$5,$6)
          ON CONFLICT (school_id, slot) DO UPDATE SET label=excluded.label, starts=excluded.starts, ends=excluded.ends, is_break=excluded.is_break`, [req.user.school_id, ...r]);
      }
      await q("DELETE FROM periods WHERE school_id=$1 AND slot > $2", [req.user.school_id, rows.length]);
      // Nothing is taught in a break, or in a period that no longer exists.
      await q("DELETE FROM timetable WHERE school_id=$1 AND (period > $2 OR period IN (SELECT slot FROM periods WHERE school_id=$1 AND is_break))", [req.user.school_id, rows.length]);
      await audit(q, req.user, "timetable.periods_changed", "school", req.user.school_id, { periods: rows.length });
    });
    res.json({ ok: true });
  });

  /* Writes or clears one box. An empty subject clears it. */
  api.put("/timetable/cell", can("structure"), async (req, res) => {
    const school = req.user.school_id;
    const cls = text(req.body.cls, "Class", { max: 12 });
    const section = text(req.body.section, "Section", { required: false, max: 12 });
    const day = whole(req.body.day, "Day", { min: 1, max: 6 });
    const period = whole(req.body.period, "Period", { min: 1, max: 14 });
    const subject = text(req.body.subject, "Subject", { required: false, max: 60 });
    const userId = req.body.user_id ? whole(req.body.user_id, "Teacher", { min: 1 }) : null;
    const { periods } = await periodsOf(db.query, school);
    const slot = periods.find((p) => p.slot === period);
    if (!slot) throw new ApiError(404, "That period is not in your school day.");
    if (slot.is_break) throw bad("Nothing is taught in a break.");
    if (!subject) {
      await db.query("DELETE FROM timetable WHERE school_id=$1 AND cls=$2 AND section=$3 AND day=$4 AND period=$5", [school, cls, section, day, period]);
      return res.json({ ok: true, cleared: true });
    }
    if (userId) {
      if (!(await one(db.query, "SELECT 1 FROM users WHERE id=$1 AND school_id=$2 AND active", [userId, school]))) throw new ApiError(404, "That teacher is not in this school.");
      const other = await one(db.query, `SELECT t.cls, t.section, u.name FROM timetable t JOIN users u ON u.id = t.user_id
        WHERE t.school_id=$1 AND t.user_id=$2 AND t.day=$3 AND t.period=$4 AND NOT (t.cls=$5 AND t.section=$6)`, [school, userId, day, period, cls, section]);
      if (other) throw new ApiError(409, `${other.name} is already teaching Class ${other.cls}${other.section && `-${other.section}`} on ${DAYS[day - 1]} in that period.`);
    }
    await db.tx(async (q) => {
      await q(`INSERT INTO timetable (school_id, cls, section, day, period, subject, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (school_id, cls, section, day, period) DO UPDATE SET subject=excluded.subject, user_id=excluded.user_id`, [school, cls, section, day, period, subject, userId]);
      await audit(q, req.user, "timetable.saved", "class", null, { cls: cls + (section && `-${section}`), day: DAYS[day - 1], period, subject });
    });
    res.json({ ok: true });
  });

  /* Copies one day of a class to the other days, where those boxes are still empty and the teacher is free. */
  api.post("/timetable/copy-day", can("structure"), async (req, res) => {
    const school = req.user.school_id;
    const cls = text(req.body.cls, "Class", { max: 12 });
    const section = text(req.body.section, "Section", { required: false, max: 12 });
    const from = whole(req.body.day, "Day", { min: 1, max: 6 });
    const source = await db.query("SELECT period, subject, user_id FROM timetable WHERE school_id=$1 AND cls=$2 AND section=$3 AND day=$4", [school, cls, section, from]);
    if (!source.length) throw bad(`${DAYS[from - 1]} is empty, so there is nothing to copy.`);
    let copied = 0;
    let skipped = 0;
    await db.tx(async (q) => {
      for (let day = 1; day <= 6; day++) {
        if (day === from) continue;
        for (const s of source) {
          if (await one(q, "SELECT 1 FROM timetable WHERE school_id=$1 AND cls=$2 AND section=$3 AND day=$4 AND period=$5", [school, cls, section, day, s.period])) continue;
          const busy = s.user_id && await one(q, "SELECT 1 FROM timetable WHERE school_id=$1 AND user_id=$2 AND day=$3 AND period=$4", [school, s.user_id, day, s.period]);
          if (busy) { skipped++; continue; }
          await q("INSERT INTO timetable (school_id, cls, section, day, period, subject, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7)", [school, cls, section, day, s.period, s.subject, s.user_id]);
          copied++;
        }
      }
      await audit(q, req.user, "timetable.saved", "class", null, { cls: cls + (section && `-${section}`), copied_from: DAYS[from - 1], boxes: copied });
    });
    res.json({ ok: true, copied, skipped });
  });
}
