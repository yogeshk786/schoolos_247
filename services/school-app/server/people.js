/* Students, their families, the school's structure, staff logins and the activity log. */
import { ApiError, bad, text, whole, oneOf, date, phone, token, today, hashPassword, tempPassword } from "./util.js";
import { ROLES, can, teaches, audit } from "./access.js";

export const STUDENT_STATUSES = ["applicant", "active", "transferred", "withdrawn", "alumni"];
const FIELDS = ["name", "cls", "section", "parent", "phone", "admission_no", "discount_percent", "emergency_phone", "dob", "status", "email"];

const one = async (q, sql, params) => (await q(sql, params))[0];
const className = (v) => text(v, "Class", { max: 12 }).replace(/^class\s*/i, "");
const sectionName = (v) => text(v, "Section", { required: false, max: 8 }).toUpperCase();
/* Spreadsheets in India often write 05/01/2027 and 1,500. */
const indianDate = (v) => {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(String(v).trim());
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : v;
};
const plainAmount = (v) => (typeof v === "string" ? v.replace(/[₹,\s]|\/-$/g, "") : v);

/* Checks one student's details. Fields left out keep the value they already have. */
function parentEmail(value) {
  const v = text(value, "Parent's email", { required: false, max: 120 }).toLowerCase();
  if (v && !/^\S+@\S+\.\S+$/.test(v)) throw bad("Parent's email does not look like an email address.");
  return v;
}

function studentFields(body, current = {}) {
  if (body.dob && date(body.dob, "Date of birth") > today()) throw bad("Date of birth cannot be in the future.");
  const b = { ...current, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) };
  const status = b.status || (body.active === false ? "withdrawn" : "active");
  return {
    name: text(b.name, "Student name"),
    cls: className(b.cls),
    section: sectionName(b.section),
    parent: text(b.parent, "Parent name"),
    phone: phone(b.phone),
    admission_no: text(b.admission_no, "Admission number", { required: false, max: 30 }),
    discount_percent: whole(b.discount_percent || 0, "Discount %", { max: 100 }),
    emergency_phone: phone(b.emergency_phone),
    email: parentEmail(b.email),
    dob: b.dob ? date(b.dob, "Date of birth") : "",
    status: oneOf(status, STUDENT_STATUSES, "Status"),
  };
}

/* The same child is the same admission number, or the same name, class and parent phone. */
async function findDuplicate(q, schoolId, f, exceptId = 0) {
  if (f.admission_no) {
    const hit = await one(q, "SELECT id, name FROM students WHERE school_id=$1 AND lower(admission_no)=lower($2) AND id<>$3", [schoolId, f.admission_no, exceptId]);
    if (hit) return { ...hit, by: "admission_no" };
  }
  // Without a phone number, only the same parent name makes it the same child.
  const hit = await one(q, "SELECT id, name FROM students WHERE school_id=$1 AND lower(name)=lower($2) AND cls=$3 AND phone=$4 AND id<>$5 AND ($4 <> '' OR lower(parent)=lower($6))",
    [schoolId, f.name, f.cls, f.phone, exceptId, f.parent]);
  return hit && { ...hit, by: "details" };
}

/* Links the student to a guardian, sharing one guardian record between brothers and sisters. */
async function linkGuardian(q, schoolId, studentId, f) {
  let guardian = f.phone && (await one(q, "SELECT id FROM guardians WHERE school_id=$1 AND phone=$2 AND lower(name)=lower($3)", [schoolId, f.phone, f.parent]));
  guardian ||= await one(q, "INSERT INTO guardians (school_id, name, phone) VALUES ($1,$2,$3) RETURNING id", [schoolId, f.parent, f.phone]);
  await q(`INSERT INTO student_guardians (school_id, student_id, guardian_id, is_primary) VALUES ($1,$2,$3,TRUE)
           ON CONFLICT (student_id, guardian_id) DO UPDATE SET is_primary = TRUE`, [schoolId, studentId, guardian.id]);
}

export async function createStudent(q, user, body) {
  const f = studentFields(body);
  const duplicate = await findDuplicate(q, user.school_id, f);
  if (duplicate) throw new ApiError(409, `${duplicate.name} is already in Students with the same ${duplicate.by === "admission_no" ? "admission number" : "name, class and phone"}.`);
  const { id } = await one(q, `INSERT INTO students (school_id, ${FIELDS.join(", ")}, active, share_token)
    VALUES (${Array.from({ length: FIELDS.length + 3 }, (_, i) => `$${i + 1}`).join(",")}) RETURNING id`,
    [user.school_id, ...FIELDS.map((k) => f[k]), f.status === "active", token()]);
  await linkGuardian(q, user.school_id, id, f);
  await audit(q, user, "student.created", "student", id, { name: f.name, cls: f.cls });
  return id;
}

async function updateStudent(q, user, id, body) {
  const current = await one(q, "SELECT * FROM students WHERE id=$1 AND school_id=$2 FOR UPDATE", [id, user.school_id]);
  if (!current) throw new ApiError(404, "Student not found.");
  // "active" is the older yes/no form of status.
  if (body.status === undefined && typeof body.active === "boolean" && body.active !== current.active) body = { ...body, status: body.active ? "active" : "withdrawn" };
  const f = studentFields(body, current);
  const changed = Object.fromEntries(FIELDS.filter((k) => String(f[k]) !== String(current[k] ?? "")).map((k) => [k, [current[k], f[k]]]));
  if (!Object.keys(changed).length) return false;
  if (["name", "cls", "phone", "admission_no"].some((k) => k in changed)) {
    const duplicate = await findDuplicate(q, user.school_id, f, id);
    if (duplicate) throw new ApiError(409, `That would duplicate ${duplicate.name}.`);
  }
  await q(`UPDATE students SET ${FIELDS.map((k, i) => `${k}=$${i + 1}`).join(", ")}, active=$${FIELDS.length + 1} WHERE id=$${FIELDS.length + 2}`,
    [...FIELDS.map((k) => f[k]), f.status === "active", id]);
  if ("parent" in changed || "phone" in changed) {
    // A new parent name or phone has not been checked yet, so the old verified link goes.
    await q("DELETE FROM student_guardians WHERE student_id=$1 AND school_id=$2 AND is_primary", [id, user.school_id]);
    await linkGuardian(q, user.school_id, id, f);
  }
  await audit(q, user, "student.updated", "student", id, changed);
  return true;
}

export function peopleRoutes(api, { db, accounts }) {
  /* ---------- students ---------- */
  api.get("/students", async (req, res) => {
    if (req.user.role !== "teacher") {
      // Screens that only need names, or only who owes money, ask for just that.
      if (req.query.view === "names") return res.json(await db.query("SELECT id, name, cls, section, active FROM students WHERE school_id=$1 ORDER BY cls, name, id", [req.user.school_id]));
      const list = await accounts(req.user.school_id);
      if (req.query.view !== "owing") return res.json(list);
      const keep = ["id", "name", "cls", "section", "parent", "phone", "active", "balance", "overdue", "daysLate", "oldestDue"];
      return res.json(list.filter((s) => s.balance > 0).map((s) => Object.fromEntries(keep.map((k) => [k, s[k]]))));
    }
    // Teachers get their own classes only, with no fee or contact details.
    const mine = await teaches(db.query, req.user);
    const rows = await db.query("SELECT id, name, cls, section, parent, admission_no, status, active FROM students WHERE school_id=$1 AND active ORDER BY cls, section, name", [req.user.school_id]);
    res.json(rows.filter(mine));
  });
  api.post("/students", async (req, res) => res.json({ id: await db.tx((q) => createStudent(q, req.user, req.body)) }));
  api.put("/students/:id", async (req, res) => {
    const id = whole(req.params.id, "Student", { min: 1 });
    await db.tx((q) => updateStudent(q, req.user, id, req.body));
    res.json({ ok: true });
  });

  /*
   * Import adds students and updates ones already there. With dryRun it only reports what would happen.
   * If any row is wrong, nothing is imported.
   */
  api.post("/students/import", can("import"), async (req, res) => {
    const rows = req.body.rows;
    if (!Array.isArray(rows) || !rows.length || rows.length > 3000) throw bad("Send between 1 and 3000 rows.");
    const errors = [];
    const seen = new Map();
    const parsed = rows.map((r, i) => {
      try {
        // Empty cells mean "no change" for a student who is already there.
        const filled = Object.fromEntries(Object.entries(r || {}).filter(([, v]) => v !== "" && v !== null));
        if (filled.dob) filled.dob = indianDate(filled.dob);
        if (filled.due_date) filled.due_date = indianDate(filled.due_date);
        if (filled.opening_due !== undefined) filled.opening_due = plainAmount(filled.opening_due);
        const fields = studentFields(filled);
        const opening = filled.opening_due === undefined ? 0 : whole(filled.opening_due, "Pending fee");
        const due = filled.due_date ? date(filled.due_date, "Due date") : today();
        for (const key of [fields.admission_no && `a:${fields.admission_no.toLowerCase()}`, `n:${fields.name.toLowerCase()}|${fields.cls}|${fields.phone || fields.parent.toLowerCase()}`].filter(Boolean)) {
          if (seen.has(key)) throw bad(`Same student as row ${seen.get(key)}.`);
          seen.set(key, i + 1);
        }
        return { row: i + 1, filled, fields, opening, due };
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        errors.push({ row: i + 1, message: err.message });
      }
    }).filter(Boolean);

    const plan = async (q) => {
      const out = [];
      for (const p of parsed) out.push({ ...p, existing: (await findDuplicate(q, req.user.school_id, p.fields))?.id });
      return out;
    };
    if (req.body.dryRun) {
      const planned = await plan(db.query);
      return res.json({
        add: planned.filter((p) => !p.existing).length, update: planned.filter((p) => p.existing).length, errors,
        sample: planned.slice(0, 10).map((p) => ({ row: p.row, name: p.fields.name, cls: p.fields.cls, section: p.fields.section, parent: p.fields.parent, action: p.existing ? "update" : "add" })),
      });
    }
    if (errors.length) throw bad(errors.slice(0, 5).map((e) => `Row ${e.row}: ${e.message}`).join(" ") + " Nothing was imported.");
    const result = await db.tx(async (q) => {
      let added = 0, updated = 0;
      for (const p of await plan(q)) {
        let id = p.existing;
        if (id) {
          await updateStudent(q, req.user, id, p.filled);
          updated++;
        } else {
          id = await createStudent(q, req.user, p.filled);
          added++;
        }
        if (p.opening > 0) {
          await q(`INSERT INTO dues (school_id, student_id, key, title, amount, due_date) VALUES ($1,$2,'opening','Pending from before',$3,$4)
                   ON CONFLICT (student_id, key) DO NOTHING`, [req.user.school_id, id, p.opening, p.due]);
        }
      }
      await audit(q, req.user, "students.imported", "import", null, { added, updated });
      return { added, updated };
    });
    res.json(result);
  });

  /* ---------- guardians ---------- */
  api.post("/students/:id/guardians/:guardian/verify", async (req, res) => {
    const ids = [whole(req.params.id, "Student", { min: 1 }), whole(req.params.guardian, "Guardian", { min: 1 })];
    await db.tx(async (q) => {
      const rows = await q("UPDATE student_guardians SET verified_at = now(), verified_by = $1 WHERE student_id=$2 AND guardian_id=$3 AND school_id=$4 RETURNING student_id",
        [req.user.id, ...ids, req.user.school_id]);
      if (!rows.length) throw new ApiError(404, "Guardian not found.");
      await audit(q, req.user, "guardian.verified", "student", ids[0], { guardian: ids[1] });
    });
    res.json({ ok: true });
  });
  api.post("/students/:id/guardians", async (req, res) => {
    const id = whole(req.params.id, "Student", { min: 1 });
    const name = text(req.body.name, "Guardian name");
    const tel = phone(req.body.phone, { required: true });
    const relation = text(req.body.relation, "Relation", { required: false, max: 30 });
    await db.tx(async (q) => {
      if (!(await one(q, "SELECT 1 FROM students WHERE id=$1 AND school_id=$2", [id, req.user.school_id]))) throw new ApiError(404, "Student not found.");
      let guardian = await one(q, "SELECT id FROM guardians WHERE school_id=$1 AND phone=$2 AND lower(name)=lower($3)", [req.user.school_id, tel, name]);
      guardian ||= await one(q, "INSERT INTO guardians (school_id, name, phone) VALUES ($1,$2,$3) RETURNING id", [req.user.school_id, name, tel]);
      await q(`INSERT INTO student_guardians (school_id, student_id, guardian_id, relation) VALUES ($1,$2,$3,$4)
               ON CONFLICT (student_id, guardian_id) DO UPDATE SET relation = excluded.relation`, [req.user.school_id, id, guardian.id, relation]);
      await audit(q, req.user, "guardian.added", "student", id, { name });
    });
    res.json({ ok: true });
  });

  /* ---------- classes, sections and subjects ---------- */
  api.get("/structure", async (req, res) => {
    const sid = [req.user.school_id];
    res.json({
      // Classes already used by students count too, so a school can start by importing.
      classes: await db.query(`SELECT cls, section, count(*) FILTER (WHERE student)::int AS students, bool_or(defined) AS defined FROM (
          SELECT cls, section, FALSE AS student, TRUE AS defined FROM classes WHERE school_id=$1
          UNION ALL SELECT cls, section, TRUE, FALSE FROM students WHERE school_id=$1 AND active) x
        GROUP BY cls, section ORDER BY cls, section`, sid),
      subjects: await db.query("SELECT id, name FROM subjects WHERE school_id=$1 ORDER BY name", sid),
    });
  });
  api.post("/classes", can("structure"), async (req, res) => {
    const cls = className(req.body.cls);
    const sections = String(req.body.sections ?? "").split(",").map((s) => sectionName(s));
    await db.tx(async (q) => {
      for (const section of new Set(sections)) await q("INSERT INTO classes (school_id, cls, section) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [req.user.school_id, cls, section]);
      await audit(q, req.user, "class.added", "class", null, { cls, sections });
    });
    res.json({ ok: true });
  });
  api.post("/subjects", can("structure"), async (req, res) => {
    await db.query("INSERT INTO subjects (school_id, name) VALUES ($1,$2) ON CONFLICT DO NOTHING", [req.user.school_id, text(req.body.name, "Subject", { max: 60 })]);
    res.json({ ok: true });
  });

  /* ---------- staff logins ---------- */
  /* "5-A, 6" means section A of class 5, and every section of class 6. */
  const classList = (value) => String(value ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => {
    const [cls, section = ""] = s.split("-");
    return { cls: className(cls), section: sectionName(section) };
  });
  async function setClasses(q, user, teacherId, classes) {
    await q("DELETE FROM teacher_classes WHERE user_id=$1 AND school_id=$2", [teacherId, user.school_id]);
    for (const c of classes) {
      await q("INSERT INTO teacher_classes (school_id, user_id, cls, section) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [user.school_id, teacherId, c.cls, c.section]);
    }
  }
  api.get("/users", can("setup"), async (req, res) => {
    const users = await db.query("SELECT id, name, email, role, active, phone FROM users WHERE school_id=$1 ORDER BY id", [req.user.school_id]);
    const links = await db.query("SELECT user_id, cls, section FROM teacher_classes WHERE school_id=$1 ORDER BY cls, section", [req.user.school_id]);
    res.json(users.map((u) => ({ ...u, classes: links.filter((l) => l.user_id === u.id).map((l) => l.cls + (l.section && `-${l.section}`)).join(", ") })));
  });
  api.post("/users", can("setup"), async (req, res) => {
    const email = text(req.body.email, "Email").toLowerCase();
    const role = oneOf(req.body.role || "staff", ROLES.filter((r) => r !== "owner"), "Role");
    const classes = role === "teacher" ? classList(req.body.classes) : [];
    if (await one(db.query, "SELECT 1 FROM users WHERE email = $1", [email])) throw new ApiError(409, "That email already has an account.");
    const name = text(req.body.name, "Name");
    const hash = await hashPassword(req.body.password);
    await db.tx(async (q) => {
      const { id } = await one(q, "INSERT INTO users (school_id, name, email, role, password_hash, phone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [req.user.school_id, name, email, role, hash, phone(req.body.phone)]);
      await setClasses(q, req.user, id, classes);
      await audit(q, req.user, "user.added", "user", id, { name, role });
    });
    res.json({ ok: true });
  });
  api.put("/users/:id/classes", can("setup"), async (req, res) => {
    const id = whole(req.params.id, "User", { min: 1 });
    const classes = classList(req.body.classes);
    await db.tx(async (q) => {
      if (!(await one(q, "SELECT 1 FROM users WHERE id=$1 AND school_id=$2 AND role='teacher'", [id, req.user.school_id]))) throw new ApiError(404, "Teacher not found.");
      await setClasses(q, req.user, id, classes);
      await audit(q, req.user, "user.classes_changed", "user", id, { classes });
    });
    res.json({ ok: true });
  });
  api.post("/users/:id/disable", can("setup"), async (req, res) => {
    const id = whole(req.params.id, "User", { min: 1 });
    await db.tx(async (q) => {
      const rows = await q("UPDATE users SET active = FALSE WHERE id=$1 AND school_id=$2 AND role <> 'owner' RETURNING id", [id, req.user.school_id]);
      if (rows.length) { await q("DELETE FROM sessions WHERE user_id=$1", [id]); await audit(q, req.user, "user.removed", "user", id); }
    });
    res.json({ ok: true });
  });

  /* A WhatsApp number for nudges and the weekly summary. Empty removes it. */
  api.put("/users/:id/phone", can("setup"), async (req, res) => {
    const id = whole(req.params.id, "User", { min: 1 });
    const rows = await db.query("UPDATE users SET phone=$1 WHERE id=$2 AND school_id=$3 RETURNING id", [phone(req.body.phone), id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "Login not found.");
    await audit(db.query, req.user, "user.phone_changed", "user", id);
    res.json({ ok: true });
  });
  api.post("/users/:id/enable", can("setup"), async (req, res) => {
    const id = whole(req.params.id, "User", { min: 1 });
    const rows = await db.query("UPDATE users SET active = TRUE WHERE id=$1 AND school_id=$2 AND NOT active RETURNING id", [id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "Login not found.");
    await audit(db.query, req.user, "user.restored", "user", id);
    res.json({ ok: true });
  });
  /* The owner gives someone a temporary password. It is returned once and never stored in readable form. */
  api.post("/users/:id/reset-password", can("setup"), async (req, res) => {
    const id = whole(req.params.id, "User", { min: 1 });
    if (id === req.user.id) throw bad("Change your own password from your name at the top of the screen.");
    const password = tempPassword();
    const hash = await hashPassword(password);
    await db.tx(async (q) => {
      const rows = await q("UPDATE users SET password_hash=$1, must_change=TRUE WHERE id=$2 AND school_id=$3 AND active RETURNING id", [hash, id, req.user.school_id]);
      if (!rows.length) throw new ApiError(404, "Login not found.");
      await q("DELETE FROM sessions WHERE user_id=$1", [id]);
      await audit(q, req.user, "password.reset", "user", id);
    });
    res.json({ password });
  });

  /* ---------- activity log ---------- */
  api.get("/audit", can("audit"), async (req, res) =>
    res.json(await db.query(`SELECT a.id, a.action, a.entity, a.entity_id, a.detail, a.created_at, CASE WHEN a.action LIKE 'support.%' THEN 'School247 support' ELSE COALESCE(u.name, 'A parent') END AS who
      FROM audit_events a LEFT JOIN users u ON u.id = a.user_id WHERE a.school_id=$1 ORDER BY a.id DESC LIMIT 200`, [req.user.school_id])));
  api.post("/exports", async (req, res) => {
    await audit(db.query, req.user, "report.exported", "export", null, { report: text(req.body.report, "Report", { max: 60 }) });
    res.json({ ok: true });
  });
}
