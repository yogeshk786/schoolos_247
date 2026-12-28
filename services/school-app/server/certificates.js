/*
 * Certificates a school office is asked for every week: bonafide, character and transfer certificates.
 * Each gets the next serial number of its kind and keeps the student's details as they were on the day
 * it was issued, so printing it again later shows the same certificate.
 */
import { ApiError, bad, text, whole, oneOf, date, today } from "./util.js";
import { can, audit } from "./access.js";

export const CERTIFICATES = ["bonafide", "character", "transfer"];
const one = async (q, sql, params) => (await q(sql, params))[0];
const parse = (row) => ({ ...row, details: JSON.parse(row.details || "{}") });

export function certificateRoutes(api, { db, account }) {
  api.get("/students/:id/certificates", async (req, res) => {
    const id = whole(req.params.id, "Student", { min: 1 });
    res.json((await db.query(`SELECT c.id, c.kind, c.serial, c.issued_on, c.details, u.name AS issued_by FROM certificates c LEFT JOIN users u ON u.id = c.issued_by
      WHERE c.student_id=$1 AND c.school_id=$2 ORDER BY c.id DESC`, [id, req.user.school_id])).map(parse));
  });

  api.post("/students/:id/certificates", can("academics"), async (req, res) => {
    const id = whole(req.params.id, "Student", { min: 1 });
    const b = req.body;
    const kind = oneOf(b.kind, CERTIFICATES, "Certificate");
    const conduct = text(b.conduct || "Good", "Conduct", { max: 60 });
    const remarks = text(b.remarks, "Remarks", { required: false, max: 200 });
    const extra = kind === "bonafide" ? { purpose: text(b.purpose, "Purpose", { required: false, max: 120 }) }
      : kind === "character" ? { conduct, remarks }
        : { left_on: b.left_on ? date(b.left_on, "Date of leaving") : today(), reason: text(b.reason, "Reason for leaving", { max: 200 }), conduct, remarks };
    if (extra.left_on > today()) throw bad("The date of leaving cannot be in the future.");
    const made = await db.tx(async (q) => {
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [req.user.school_id]); // serial numbers are given one at a time
      const s = await one(q, "SELECT id, name, cls, section, parent, dob, admission_no, enrolment_no, admitted_on FROM students WHERE id=$1 AND school_id=$2", [id, req.user.school_id]);
      if (!s) throw new ApiError(404, "Student not found.");
      const school = await one(q, "SELECT academic_year FROM schools WHERE id=$1", [req.user.school_id]);
      const details = { name: s.name, cls: s.cls, section: s.section, parent: s.parent, dob: s.dob, admission_no: s.admission_no, enrolment_no: s.enrolment_no, admitted_on: s.admitted_on, academic_year: school.academic_year, ...extra };
      // A transfer certificate says whether fees are cleared; it is not refused if they are not.
      if (kind === "transfer") details.pending = (await account(q, req.user.school_id, id)).balance;
      const { serial } = await one(q, "SELECT COALESCE(max(serial), 0) + 1 AS serial FROM certificates WHERE school_id=$1 AND kind=$2", [req.user.school_id, kind]);
      const row = await one(q, "INSERT INTO certificates (school_id, student_id, kind, serial, issued_on, details, issued_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, kind, serial, issued_on, details",
        [req.user.school_id, id, kind, serial, today(), JSON.stringify(details), req.user.id]);
      // Leaving with a transfer certificate can also mark the student as transferred, so they drop off the class lists.
      if (kind === "transfer" && (b.mark_left === true || b.mark_left === "on")) await q("UPDATE students SET status='transferred', active=FALSE WHERE id=$1", [id]);
      await audit(q, req.user, "certificate.issued", "student", id, { kind, serial });
      return row;
    });
    res.json(parse(made));
  });
}
