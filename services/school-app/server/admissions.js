/* The admissions pipeline: who is following up, what was said, and the step from enquiry to student. */
import { ApiError, bad, text, whole, oneOf, date, phone, today } from "./util.js";
import { audit } from "./access.js";
import { createStudent } from "./people.js";
import { chargeStudent, lockSchool } from "./charging.js";

export const STAGES = ["new", "contacted", "visit", "applied", "documents", "offered", "admitted", "lost"];
const PRIORITIES = ["low", "normal", "high"];
const EVENTS = ["call", "visit", "message", "note"];

const one = async (q, sql, params) => (await q(sql, params))[0];
const event = (q, user, leadId, kind, note) =>
  q("INSERT INTO lead_events (school_id, lead_id, user_id, kind, note) VALUES ($1,$2,$3,$4,$5)", [user.school_id, leadId, user.id, kind, note]);

async function owner(q, schoolId, id) {
  if (!id) return null;
  const n = whole(id, "Person", { min: 1 });
  if (!(await one(q, "SELECT 1 FROM users WHERE id=$1 AND school_id=$2 AND active AND role <> 'teacher'", [n, schoolId]))) throw bad("Choose someone from your office.");
  return n;
}

/* One open enquiry per child and phone number, so two people do not chase the same family. */
const openEnquiry = (q, schoolId, child, tel) => tel && one(q,
  "SELECT id FROM leads WHERE school_id=$1 AND lower(child)=lower($2) AND phone=$3 AND status NOT IN ('admitted','lost')", [schoolId, child, tel]);

export function publicEnquiryRoutes(app, { db, limit, schoolBySlug, live }) {
  app.get("/api/public/enquiry/:slug", async (req, res) => {
    const s = await schoolBySlug(req.params.slug);
    const classes = (await db.query("SELECT cls FROM classes WHERE school_id=$1 UNION SELECT cls FROM students WHERE school_id=$1 AND active", [s.id])).map((r) => r.cls);
    res.json({ school: s.name, classes: classes.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) });
  });
  app.post("/api/public/enquiry/:slug", limit("enquiry", 8, 60), async (req, res) => {
    const s = await schoolBySlug(req.params.slug);
    const b = req.body;
    if (b.website) return res.json({ ok: true }); // hidden field that only bots fill in
    const lead = [text(b.child, "Child's name"), text(b.cls, "Class", { max: 12 }), text(b.parent, "Parent's name"),
      phone(b.phone, { required: true }), text(b.note, "Message", { required: false, max: 500 })];
    // With apply, the same form is an application for admission: a few more details, and the enquiry starts at "Applied".
    const applying = Boolean(b.apply);
    const more = applying ? [date(b.dob, "Date of birth"), text(b.previous_school, "Previous school", { required: false, max: 120 }), text(b.address, "Address", { max: 300 }),
      text(b.email, "Email", { required: false, max: 120 })] : null;
    if (more && more[0] > today()) throw bad("The date of birth cannot be in the future.");
    // A parent who sends the form twice gets the same thank you, and the school keeps one enquiry.
    const open = await openEnquiry(db.query, s.id, lead[0], lead[3]);
    if (open && applying) {
      // Someone who asked first and applies later: their enquiry moves on, it is not written twice.
      await db.query(`UPDATE leads SET dob=$1, previous_school=$2, address=$3, email=$4, applied_online=TRUE, cls=$5,
        status = CASE WHEN status IN ('new','contacted','visit') THEN 'applied' ELSE status END WHERE id=$6`, [...more, lead[1], open.id]);
      await live?.bump(s.id, false);
    } else if (!open) {
      await db.query(`INSERT INTO leads (school_id, child, cls, parent, phone, note, source, created, follow_up, status, dob, previous_school, address, email, applied_online)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11,$12,$13,$14)`,
      [s.id, ...lead, applying ? "Online application" : "Website form", today(), applying ? "applied" : "new", ...(more || ["", "", "", ""]), applying]);
      await live?.bump(s.id, false); // the office sees it without reloading
    }
    res.json({ ok: true });
  });
}

export function admissionRoutes(api, { db }) {
  api.get("/assignees", async (req, res) =>
    res.json(await db.query("SELECT id, name FROM users WHERE school_id=$1 AND active AND role <> 'teacher' ORDER BY name", [req.user.school_id])));

  api.get("/leads", async (req, res) => res.json(await db.query(
    `SELECT l.*, u.name AS owner FROM leads l LEFT JOIN users u ON u.id = l.owner_id WHERE l.school_id=$1 ORDER BY l.id DESC`, [req.user.school_id])));

  api.get("/leads/report", async (req, res) => {
    const by = (column) => db.query(`SELECT ${column} AS name, count(*)::int AS total, count(*) FILTER (WHERE status='admitted')::int AS admitted
      FROM leads WHERE school_id=$1 GROUP BY ${column} ORDER BY total DESC`, [req.user.school_id]);
    // Seats: for every class that has a seat count, how many are taken and how many enquiries are still open.
    const seats = await db.query(`SELECT c.cls, sum(c.capacity)::int AS capacity,
        (SELECT count(*)::int FROM students s WHERE s.school_id=$1 AND s.active AND lower(s.cls)=lower(c.cls)) AS students,
        (SELECT count(*)::int FROM leads l WHERE l.school_id=$1 AND lower(l.cls)=lower(c.cls) AND l.status NOT IN ('admitted','lost')) AS enquiries
      FROM classes c WHERE c.school_id=$1 GROUP BY c.cls HAVING sum(c.capacity) > 0 ORDER BY c.cls`, [req.user.school_id]);
    res.json({ stages: await by("status"), sources: await by("source"), seats });
  });

  api.get("/leads/:id/events", async (req, res) => res.json(await db.query(
    `SELECT e.id, e.kind, e.note, e.created_at, u.name AS who FROM lead_events e LEFT JOIN users u ON u.id = e.user_id
     WHERE e.lead_id=$1 AND e.school_id=$2 ORDER BY e.id DESC`, [whole(req.params.id, "Enquiry", { min: 1 }), req.user.school_id])));

  api.post("/leads", async (req, res) => {
    const b = req.body;
    const child = text(b.child, "Child's name");
    const tel = phone(b.phone);
    await db.tx(async (q) => {
      if (await openEnquiry(q, req.user.school_id, child, tel)) throw new ApiError(409, "There is already an open enquiry for this child and phone number.");
      const { id } = await one(q, `INSERT INTO leads (school_id, child, cls, parent, phone, source, note, created, owner_id, follow_up, priority)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`, [
        req.user.school_id, child, text(b.cls, "Class", { max: 12 }), text(b.parent, "Parent's name"), tel, text(b.source, "Source", { max: 40 }),
        text(b.note, "Note", { required: false, max: 500 }), today(),
        (await owner(q, req.user.school_id, b.owner_id)) ?? req.user.id,
        b.follow_up ? date(b.follow_up, "Follow-up date") : today(), oneOf(b.priority || "normal", PRIORITIES, "Priority")]);
      await event(q, req.user, id, "note", "Enquiry added");
      await audit(q, req.user, "enquiry.added", "lead", id, { child });
    });
    res.json({ ok: true });
  });

  /* Changes only what is sent. Admitting creates the student in the same transaction. */
  api.put("/leads/:id", async (req, res) => {
    const id = whole(req.params.id, "Enquiry", { min: 1 });
    const b = req.body;
    const fees = await db.tx(async (q) => {
      if (b.fees) await lockSchool(q, req.user.school_id);
      const lead = await one(q, "SELECT * FROM leads WHERE id=$1 AND school_id=$2 FOR UPDATE", [id, req.user.school_id]);
      if (!lead) throw new ApiError(404, "Enquiry not found.");
      if (lead.status === "admitted") throw new ApiError(409, "This child is already admitted.");
      const next = {
        status: b.status === undefined ? lead.status : oneOf(b.status, STAGES, "Stage"),
        note: b.note === undefined ? lead.note : text(b.note, "Note", { required: false, max: 500 }),
        owner_id: b.owner_id === undefined ? lead.owner_id : await owner(q, req.user.school_id, b.owner_id),
        follow_up: b.follow_up === undefined ? lead.follow_up : b.follow_up ? date(b.follow_up, "Follow-up date") : "",
        priority: b.priority === undefined ? lead.priority : oneOf(b.priority, PRIORITIES, "Priority"),
        lost_reason: lead.lost_reason,
      };
      if (next.status === "lost" && lead.status !== "lost") next.lost_reason = text(b.lost_reason, "Reason for not joining", { max: 200 });
      if (next.status === "admitted" || next.status === "lost") next.follow_up = "";
      await q("UPDATE leads SET status=$1, note=$2, owner_id=$3, follow_up=$4, priority=$5, lost_reason=$6 WHERE id=$7",
        [next.status, next.note, next.owner_id, next.follow_up, next.priority, next.lost_reason, id]);
      if (next.status !== lead.status) {
        await event(q, req.user, id, "stage", `${lead.status} → ${next.status}${next.status === "lost" ? `: ${next.lost_reason}` : ""}`);
        await audit(q, req.user, "enquiry.updated", "lead", id, { status: [lead.status, next.status] });
      }
      if (next.status === "admitted") {
        const student = await createStudent(q, req.user, { name: lead.child, cls: lead.cls, section: b.section, parent: lead.parent, phone: lead.phone, admission_no: b.admission_no });
        return chargeStudent(q, req.user, student, b.fees);
      }
      return null;
    });
    res.json({ ok: true, fees });
  });

  /* A call, visit or message, and when to get back to the family. */
  api.post("/leads/:id/events", async (req, res) => {
    const id = whole(req.params.id, "Enquiry", { min: 1 });
    const kind = oneOf(req.body.kind, EVENTS, "Kind");
    const note = text(req.body.note, "What happened", { max: 500 });
    await db.tx(async (q) => {
      const lead = await one(q, "SELECT status, follow_up FROM leads WHERE id=$1 AND school_id=$2 FOR UPDATE", [id, req.user.school_id]);
      if (!lead) throw new ApiError(404, "Enquiry not found.");
      await event(q, req.user, id, kind, note);
      const follow = req.body.follow_up ? date(req.body.follow_up, "Follow-up date") : lead.follow_up;
      const status = lead.status === "new" && kind !== "note" ? "contacted" : lead.status;
      await q("UPDATE leads SET follow_up=$1, status=$2 WHERE id=$3", [follow, status, id]);
    });
    res.json({ ok: true });
  });
}
