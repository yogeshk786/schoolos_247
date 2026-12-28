/* School notices. Parents read them in their login; sending one on WhatsApp needs approval, except an urgent one, which goes at once. */
import { ApiError, bad, text, whole, date, today } from "./util.js";
import { can, audit } from "./access.js";
import { notify } from "./notify.js";
import { filesBy } from "./files.js";

/* "5-A, 6" reaches section A of class 5 and all of class 6. Empty reaches everyone. */
export const reaches = (audience, student) =>
  !audience || audience.split(",").map((a) => a.trim().replace(/^class\s*/i, "").toUpperCase()).some((a) =>
    a === String(student.cls).toUpperCase() || a === `${student.cls}-${student.section}`.toUpperCase());

export const current = async (q, schoolId) =>
  q("SELECT id, title, body, audience, expires_on, created_at, urgent FROM notices WHERE school_id=$1 AND NOT withdrawn AND (expires_on = '' OR expires_on >= $2) ORDER BY urgent DESC, id DESC LIMIT 50",
    [schoolId, today()]);

/* Parents who have a login and a checked link to a child. A notice can only be "read" by them. */
const parentsWithLogin = (q, schoolId) => q(`SELECT l.guardian_id, g.name, s.id AS student_id, s.name AS child, s.cls, s.section FROM student_guardians l
  JOIN parent_accounts p ON p.guardian_id = l.guardian_id AND p.password_hash <> '' JOIN guardians g ON g.id = l.guardian_id JOIN students s ON s.id = l.student_id
  WHERE l.school_id=$1 AND l.verified_at IS NOT NULL AND s.active ORDER BY g.name, s.name`, [schoolId]);

export function noticeRoutes(api, { db, urgent }) {
  api.get("/notices", async (req, res) => {
    const sid = req.user.school_id;
    const list = await current(db.query, sid);
    const parents = await parentsWithLogin(db.query, sid);
    const reads = await db.query("SELECT notice_id, guardian_id FROM notice_reads WHERE school_id=$1", [sid]);
    const files = await filesBy(db.query, sid, "notice", list.map((n) => n.id));
    res.json(list.map((n) => {
      const reached = new Set(parents.filter((p) => reaches(n.audience, p)).map((p) => p.guardian_id));
      return { ...n, files: files(n.id), parents: reached.size, read: reads.filter((r) => r.notice_id === n.id && reached.has(r.guardian_id)).length };
    }));
  });

  /* Who has opened one notice, and who has not, so the office knows whom to call. */
  api.get("/notices/:id/readers", can("message"), async (req, res) => {
    const id = whole(req.params.id, "Notice", { min: 1 });
    const n = (await db.query("SELECT audience FROM notices WHERE id=$1 AND school_id=$2", [id, req.user.school_id]))[0];
    if (!n) throw new ApiError(404, "Notice not found.");
    const reads = new Map((await db.query("SELECT guardian_id, read_at FROM notice_reads WHERE notice_id=$1 AND school_id=$2", [id, req.user.school_id])).map((r) => [r.guardian_id, r.read_at]));
    const byParent = new Map();
    for (const p of (await parentsWithLogin(db.query, req.user.school_id)).filter((x) => reaches(n.audience, x))) {
      const row = byParent.get(p.guardian_id) || { name: p.name, children: [], read_at: reads.get(p.guardian_id) || null };
      row.children.push(`${p.child} (${p.cls}${p.section && `-${p.section}`})`);
      byParent.set(p.guardian_id, row);
    }
    res.json([...byParent.values()].sort((a, b) => Number(Boolean(a.read_at)) - Number(Boolean(b.read_at)) || a.name.localeCompare(b.name)));
  });

  api.post("/notices", can("message"), async (req, res) => {
    const b = req.body;
    const title = text(b.title, "Title", { max: 120 });
    const isUrgent = b.urgent === true || b.urgent === "on" || b.urgent === "true";
    if (b.expires_on && date(b.expires_on, "Show until") < today()) throw bad("That last day has already passed.");
    const id = await db.tx(async (q) => {
      const rows = await q("INSERT INTO notices (school_id, title, body, audience, expires_on, created_by, urgent) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [
        req.user.school_id, title, text(b.body, "Notice", { max: 1000 }), text(b.audience, "Classes", { required: false, max: 200 }),
        b.expires_on ? date(b.expires_on, "Show until") : "", req.user.id, isUrgent]);
      const students = await q("SELECT id, cls, section FROM students WHERE school_id=$1 AND active", [req.user.school_id]);
      const reached = students.filter((s) => reaches(b.audience, s));
      if (students.length && !reached.length) throw bad("No student is in those classes. Write them like 5-A, 6.");
      await notify(q, req.user.school_id, reached.map((s) => s.id), "notice", `${isUrgent ? "URGENT" : "Notice"}: ${title}`);
      await audit(q, req.user, isUrgent ? "notice.urgent" : "notice.published", "notice", rows[0].id, { title });
      return rows[0].id;
    });
    // An urgent notice is also written to every parent it reaches straight away, with no second approval.
    const messages = isUrgent && urgent ? await urgent(req, id) : 0;
    res.json({ ok: true, id, messages });
  });
  api.post("/notices/:id/withdraw", can("message"), async (req, res) => {
    const id = whole(req.params.id, "Notice", { min: 1 });
    const rows = await db.query("UPDATE notices SET withdrawn = TRUE WHERE id=$1 AND school_id=$2 RETURNING id", [id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "Notice not found.");
    await audit(db.query, req.user, "notice.withdrawn", "notice", id);
    res.json({ ok: true });
  });
}
