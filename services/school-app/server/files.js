/*
 * Small files kept with a record: a student's documents, a medical note on a leave request,
 * a worksheet with homework, a circular with a notice. They are stored in the database, so they are
 * kept small: pictures are shrunk in the browser before they are sent, and a school has a total limit.
 */
import { ApiError, bad, text, whole, oneOf } from "./util.js";
import { allowed, teaches, audit } from "./access.js";

export const FILE_KINDS = ["student", "leave", "homework", "notice"];
export const MAX_BYTES = 1_300_000;
const TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const PER_RECORD = { student: 12, leave: 3, homework: 3, notice: 3, photo: 1 };
const MAX_PHOTO = 400_000; // the browser sends a cropped picture of about 40 KB
const one = async (q, sql, params) => (await q(sql, params))[0];

/* The first bytes must be what the type claims, so a renamed file is refused. */
function looksLike(mime, b) {
  if (mime === "application/pdf") return b.subarray(0, 5).toString("latin1") === "%PDF-";
  if (mime === "image/jpeg") return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (mime === "image/png") return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP";
}

/* Checks what a browser sent: { name, mime, data } with data in base64. */
export function readUpload(file) {
  if (!file || typeof file !== "object") throw bad("Choose a file.");
  const mime = String(file.mime || "").toLowerCase();
  if (!TYPES.includes(mime)) throw bad("Only a PDF or a picture (JPG, PNG, WebP) can be attached.");
  const data = String(file.data || "").replace(/^data:[^,]*,/, "");
  if (!data || data.length > 2_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw bad(data.length > 2_000_000 ? "That file is too large. Keep it under 1.3 MB." : "The file could not be read.");
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > MAX_BYTES) throw bad("That file is too large. Keep it under 1.3 MB.");
  if (bytes.length < 16 || !looksLike(mime, bytes)) throw bad("That file is not a real PDF or picture.");
  const name = text(String(file.name || "file").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 120), "File name", { max: 120 });
  return { name, mime, size: bytes.length, base64: bytes.toString("base64") };
}

export async function storeFile(q, { env, schoolId, kind, refId, label = "", file, userId = null, guardianId = null }) {
  const quota = (Number(env.FILE_QUOTA_MB) > 0 ? Number(env.FILE_QUOTA_MB) : 200) * 1_000_000;
  const used = Number((await one(q, "SELECT COALESCE(sum(size), 0)::bigint AS n FROM files WHERE school_id=$1", [schoolId])).n);
  if (used + file.size > quota) throw new ApiError(409, "The school's file space is full. Remove some files, or ask School247 for more space.");
  const held = (await one(q, "SELECT count(*)::int AS n FROM files WHERE school_id=$1 AND kind=$2 AND ref_id=$3", [schoolId, kind, refId])).n;
  if (held >= PER_RECORD[kind]) throw bad(`This already has ${held} files, which is the most it can hold. Remove one first.`);
  return one(q, `INSERT INTO files (school_id, kind, ref_id, label, name, mime, size, data, uploaded_by, guardian_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,decode($8,'base64'),$9,$10) RETURNING id, name`, [schoolId, kind, refId, label, file.name, file.mime, file.size, file.base64, userId, guardianId]);
}

export const listFiles = async (q, schoolId, kind, refIds) => (refIds.length
  ? q("SELECT id, ref_id, label, name, mime, size, created_at FROM files WHERE school_id=$1 AND kind=$2 AND ref_id = ANY($3::int[]) ORDER BY id", [schoolId, kind, refIds]) : []);
/* The files of each record, as a short list to show beside it. */
export const filesBy = async (q, schoolId, kind, refIds) => {
  const all = await listFiles(q, schoolId, kind, refIds);
  return (id) => all.filter((f) => f.ref_id === id).map(({ id: fid, name, label }) => ({ id: fid, name, label }));
};

/* keep: a photo may stay in the person's own browser for an hour, so a list of students does not fetch every face again. A new photo has a new address. */
export async function sendFile(res, q, id, schoolId, { keep = false } = {}) {
  const f = await one(q, "SELECT name, mime, encode(data, 'base64') AS data FROM files WHERE id=$1 AND school_id=$2", [id, schoolId]);
  if (!f) throw new ApiError(404, "File not found.");
  res.set({ "Content-Type": f.mime, "Content-Disposition": `inline; filename="${f.name.replace(/[^\x20-\x7e]|"/g, "_")}"`, "Cache-Control": keep ? "private, max-age=3600" : "private, no-store" });
  res.send(Buffer.from(f.data.replace(/\s/g, ""), "base64"));
}

export function fileRoutes(api, { db, env }) {
  /*
   * Who may see or change the files of a record. Office staff handle student documents and leave notes;
   * homework files follow the homework rules (the class teacher or principal writes); notices need permission to message parents.
   */
  async function check(user, kind, refId, write) {
    const sid = user.school_id, teacher = user.role === "teacher";
    const mine = teacher ? await teaches(db.query, user) : () => true;
    if (kind === "student") {
      if (teacher) throw new ApiError(403, "Teachers cannot open this.");
      if (!(await one(db.query, "SELECT 1 FROM students WHERE id=$1 AND school_id=$2", [refId, sid]))) throw new ApiError(404, "Student not found.");
    } else if (kind === "photo") {
      const s = await one(db.query, "SELECT cls, section FROM students WHERE id=$1 AND school_id=$2", [refId, sid]);
      if (!s) throw new ApiError(404, "Student not found.");
      if (teacher && (write || !mine(s))) throw new ApiError(403, "Teachers cannot open this.");
    } else if (kind === "leave") {
      const l = await one(db.query, "SELECT s.cls, s.section FROM leave_requests r JOIN students s ON s.id = r.student_id WHERE r.id=$1 AND r.school_id=$2", [refId, sid]);
      if (!l) throw new ApiError(404, "Leave request not found.");
      if (teacher && (write || !mine(l))) throw new ApiError(403, "Teachers cannot open this.");
    } else if (kind === "homework") {
      const h = await one(db.query, "SELECT cls, section FROM homework WHERE id=$1 AND school_id=$2", [refId, sid]);
      if (!h) throw new ApiError(404, "Homework not found.");
      if (teacher ? !mine(h) : write && !allowed(user.role).academics) throw new ApiError(403, "Only the class teacher or principal can do this.");
    } else {
      if (teacher || (write && !allowed(user.role).message)) throw new ApiError(403, "You do not have permission to do this.");
      if (!(await one(db.query, "SELECT 1 FROM notices WHERE id=$1 AND school_id=$2", [refId, sid]))) throw new ApiError(404, "Notice not found.");
    }
  }

  api.get("/files", async (req, res) => {
    const kind = oneOf(req.query.kind, FILE_KINDS, "Kind");
    const refId = whole(req.query.ref_id, "Record", { min: 1 });
    await check(req.user, kind, refId, false);
    res.json(await listFiles(db.query, req.user.school_id, kind, [refId]));
  });
  api.post("/files", async (req, res) => {
    const kind = oneOf(req.body.kind, FILE_KINDS, "Kind");
    const refId = whole(req.body.ref_id, "Record", { min: 1 });
    await check(req.user, kind, refId, true);
    const file = readUpload(req.body.file);
    const label = text(req.body.label, "What it is", { required: false, max: 60 });
    const saved = await db.tx(async (q) => {
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [req.user.school_id]); // one at a time, so the space limit holds
      const f = await storeFile(q, { env, schoolId: req.user.school_id, kind, refId, label, file, userId: req.user.id });
      await audit(q, req.user, "file.added", kind, refId, { name: file.name, label });
      return f;
    });
    res.json(saved);
  });
  api.get("/files/:id", async (req, res) => {
    const id = whole(req.params.id, "File", { min: 1 });
    const f = await one(db.query, "SELECT kind, ref_id FROM files WHERE id=$1 AND school_id=$2", [id, req.user.school_id]);
    if (!f) throw new ApiError(404, "File not found.");
    await check(req.user, f.kind, f.ref_id, false);
    await sendFile(res, db.query, id, req.user.school_id, { keep: f.kind === "photo" });
  });
  /* A student's photo. A new one takes the place of the old one; sending none removes it. */
  api.post("/students/:id/photo", async (req, res) => {
    const id = whole(req.params.id, "Student", { min: 1 });
    await check(req.user, "photo", id, true);
    const file = req.body.file ? readUpload(req.body.file) : null;
    if (file && !file.mime.startsWith("image/")) throw bad("Choose a photo, not a PDF.");
    if (file && file.size > MAX_PHOTO) throw bad("That photo is too large. Keep it under 400 KB.");
    const photo = await db.tx(async (q) => {
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [req.user.school_id]);
      await q("DELETE FROM files WHERE school_id=$1 AND kind='photo' AND ref_id=$2", [req.user.school_id, id]);
      const f = file && await storeFile(q, { env, schoolId: req.user.school_id, kind: "photo", refId: id, label: "Photo", file, userId: req.user.id });
      await q("UPDATE students SET photo_id=$1 WHERE id=$2 AND school_id=$3", [f?.id ?? null, id, req.user.school_id]);
      await audit(q, req.user, f ? "student.photo_added" : "student.photo_removed", "student", id);
      return f?.id ?? null;
    });
    res.json({ ok: true, photo_id: photo });
  });
  api.post("/files/:id/delete", async (req, res) => {
    const id = whole(req.params.id, "File", { min: 1 });
    const f = await one(db.query, "SELECT kind, ref_id, name FROM files WHERE id=$1 AND school_id=$2", [id, req.user.school_id]);
    if (!f) throw new ApiError(404, "File not found.");
    await check(req.user, f.kind, f.ref_id, true);
    await db.query("DELETE FROM files WHERE id=$1 AND school_id=$2", [id, req.user.school_id]);
    await audit(db.query, req.user, "file.removed", f.kind, f.ref_id, { name: f.name });
    res.json({ ok: true });
  });
}
