/* School notices. Parents read them on their statement page; sending one on WhatsApp still needs approval. */
import { ApiError, bad, text, whole, date, today } from "./util.js";
import { can, audit } from "./access.js";
import { notify } from "./notify.js";

/* "5-A, 6" reaches section A of class 5 and all of class 6. Empty reaches everyone. */
export const reaches = (audience, student) =>
  !audience || audience.split(",").map((a) => a.trim().replace(/^class\s*/i, "").toUpperCase()).some((a) =>
    a === String(student.cls).toUpperCase() || a === `${student.cls}-${student.section}`.toUpperCase());

export const current = async (q, schoolId) =>
  q("SELECT id, title, body, audience, expires_on, created_at FROM notices WHERE school_id=$1 AND NOT withdrawn AND (expires_on = '' OR expires_on >= $2) ORDER BY id DESC LIMIT 50",
    [schoolId, today()]);

export function noticeRoutes(api, { db }) {
  api.get("/notices", async (req, res) => res.json(await current(db.query, req.user.school_id)));
  api.post("/notices", can("message"), async (req, res) => {
    const b = req.body;
    const title = text(b.title, "Title", { max: 120 });
    if (b.expires_on && date(b.expires_on, "Show until") < today()) throw bad("That last day has already passed.");
    await db.tx(async (q) => {
      const rows = await q("INSERT INTO notices (school_id, title, body, audience, expires_on, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [
        req.user.school_id, title, text(b.body, "Notice", { max: 1000 }), text(b.audience, "Classes", { required: false, max: 200 }),
        b.expires_on ? date(b.expires_on, "Show until") : "", req.user.id]);
      const students = await q("SELECT id, cls, section FROM students WHERE school_id=$1 AND active", [req.user.school_id]);
      const reached = students.filter((s) => reaches(b.audience, s));
      if (students.length && !reached.length) throw bad("No student is in those classes. Write them like 5-A, 6.");
      await notify(q, req.user.school_id, reached.map((s) => s.id), "notice", `Notice: ${title}`);
      await audit(q, req.user, "notice.published", "notice", rows[0].id, { title });
    });
    res.json({ ok: true });
  });
  api.post("/notices/:id/withdraw", can("message"), async (req, res) => {
    const id = whole(req.params.id, "Notice", { min: 1 });
    const rows = await db.query("UPDATE notices SET withdrawn = TRUE WHERE id=$1 AND school_id=$2 RETURNING id", [id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "Notice not found.");
    await audit(db.query, req.user, "notice.withdrawn", "notice", id);
    res.json({ ok: true });
  });
}
