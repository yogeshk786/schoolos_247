/* The school calendar: events, holidays and meetings. Staff all see it; a parent sees what is for their child's class. */
import { ApiError, bad, text, whole, oneOf, date, today, daysBetween } from "./util.js";
import { can, audit } from "./access.js";
import { notify } from "./notify.js";
import { reaches } from "./notices.js";

export const KINDS = ["Event", "Holiday", "Parent meeting", "Sports", "Trip"];
const COLUMNS = "id, title, kind, starts_on, ends_on, start_time, end_time, place, audience, details";

/* "Sat 10 Jan 2027". The weekday is always written, because people (and the assistant) get it wrong when they work it out. */
export const dayText = (day) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(day + "T00:00:00Z")).replace(",", "");
const clockText = (t) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
export const timeText = (x) => (x.start_time ? clockText(x.start_time) + (x.end_time ? ` to ${clockText(x.end_time)}` : "") : "");
export const whenText = (e) => [e.ends_on === e.starts_on ? dayText(e.starts_on) : `${dayText(e.starts_on)} to ${dayText(e.ends_on)}`, timeText(e)].filter(Boolean).join(", ");

/* Everything still to come, and anything going on today. */
export const upcoming = (q, schoolId) => q(`SELECT ${COLUMNS} FROM school_events WHERE school_id=$1 AND NOT withdrawn AND ends_on >= $2 ORDER BY starts_on, start_time, id LIMIT 200`, [schoolId, today()]);

function read(b) {
  const starts = date(b.starts_on, "Date");
  const ends = b.ends_on ? date(b.ends_on, "Last day") : starts;
  if (ends < starts) throw bad("The last day is before the first day.");
  if (daysBetween(starts, ends) > 120) throw bad("An event can last up to 120 days.");
  if (ends < today()) throw bad("That date has already passed.");
  const time = (value, label) => {
    const t = text(value, label, { required: false, max: 5 });
    if (t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw bad(`${label} looks like 09:30.`);
    return t;
  };
  const from = time(b.start_time, "Start time");
  const to = time(b.end_time, "End time");
  if (to && !from) throw bad("Give the start time too.");
  if (to && starts === ends && to <= from) throw bad("The end time must be after the start time.");
  return [text(b.title, "Name of the event", { max: 120 }), oneOf(b.kind || "Event", KINDS, "Kind"), starts, ends, from, to,
    text(b.place, "Place", { required: false, max: 120 }), text(b.audience, "Classes", { required: false, max: 200 }), text(b.details, "Details", { required: false, max: 600 })];
}

export function eventRoutes(api, { db }) {
  /* Tells the parents it is for, in the parent app. Refuses classes that nobody is in, which is nearly always a slip. */
  async function tell(q, schoolId, audience, title) {
    const students = await q("SELECT id, cls, section FROM students WHERE school_id=$1 AND active", [schoolId]);
    const reached = students.filter((s) => reaches(audience, s));
    if (students.length && !reached.length) throw bad("No student is in those classes. Write them like 5-A, 6.");
    await notify(q, schoolId, reached.map((s) => s.id), "event", title);
  }

  api.get("/events", async (req, res) => {
    if (!req.query.past) return res.json(await upcoming(db.query, req.user.school_id));
    res.json(await db.query(`SELECT ${COLUMNS} FROM school_events WHERE school_id=$1 AND NOT withdrawn AND ends_on < $2 ORDER BY starts_on DESC, id DESC LIMIT 100`, [req.user.school_id, today()]));
  });

  api.post("/events", can("message"), async (req, res) => {
    const v = read(req.body);
    const id = await db.tx(async (q) => {
      const [made] = await q(`INSERT INTO school_events (school_id, created_by, title, kind, starts_on, ends_on, start_time, end_time, place, audience, details)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${COLUMNS}`, [req.user.school_id, req.user.id, ...v]);
      await tell(q, req.user.school_id, made.audience, `${made.kind}: ${made.title}, ${whenText(made)}`);
      await audit(q, req.user, "event.added", "event", made.id, { title: made.title, date: made.starts_on });
      return made.id;
    });
    res.json({ ok: true, id });
  });

  api.put("/events/:id", can("message"), async (req, res) => {
    const id = whole(req.params.id, "Event", { min: 1 });
    const v = read(req.body);
    await db.tx(async (q) => {
      const [was] = await q(`SELECT ${COLUMNS} FROM school_events WHERE id=$1 AND school_id=$2 AND NOT withdrawn FOR UPDATE`, [id, req.user.school_id]);
      if (!was) throw new ApiError(404, "Event not found.");
      const [now] = await q(`UPDATE school_events SET title=$3, kind=$4, starts_on=$5, ends_on=$6, start_time=$7, end_time=$8, place=$9, audience=$10, details=$11
        WHERE id=$1 AND school_id=$2 RETURNING ${COLUMNS}`, [id, req.user.school_id, ...v]);
      // A corrected spelling is not news. A new date, time or place is.
      if (whenText(was) !== whenText(now) || was.place !== now.place || was.audience !== now.audience) {
        await tell(q, req.user.school_id, now.audience, `Changed: ${now.title}, ${whenText(now)}${now.place ? `, ${now.place}` : ""}`);
      }
      await audit(q, req.user, "event.changed", "event", id, { title: now.title, date: now.starts_on });
    });
    res.json({ ok: true });
  });

  api.post("/events/:id/cancel", can("message"), async (req, res) => {
    const id = whole(req.params.id, "Event", { min: 1 });
    await db.tx(async (q) => {
      const [gone] = await q(`UPDATE school_events SET withdrawn=TRUE WHERE id=$1 AND school_id=$2 AND NOT withdrawn RETURNING ${COLUMNS}`, [id, req.user.school_id]);
      if (!gone) throw new ApiError(404, "Event not found.");
      if (gone.ends_on >= today()) {
        const students = await q("SELECT id, cls, section FROM students WHERE school_id=$1 AND active", [req.user.school_id]);
        await notify(q, req.user.school_id, students.filter((s) => reaches(gone.audience, s)).map((s) => s.id), "event", `Cancelled: ${gone.title}, ${whenText(gone)}`);
      }
      await audit(q, req.user, "event.cancelled", "event", id, { title: gone.title });
    });
    res.json({ ok: true });
  });
}
