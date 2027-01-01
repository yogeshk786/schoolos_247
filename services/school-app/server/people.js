/* Students, their families, the school's structure, staff logins and the activity log. */
import { ApiError, bad, text, whole, oneOf, date, phone, token, today, hashPassword, tempPassword } from "./util.js";
import { ROLES, can, teaches, audit } from "./access.js";
import { SCHEMA } from "./db.js";
import { chargeStudent, lockSchool } from "./charging.js";
import { ownClass } from "./sheet.js";

export const STUDENT_STATUSES = ["applicant", "active", "transferred", "withdrawn", "alumni"];
const FIELDS = ["name", "cls", "section", "parent", "phone", "admission_no", "discount_percent", "emergency_phone", "dob", "status", "email", "medical", "admitted_on"];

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
    medical: text(b.medical, "Medical notes", { required: false, max: 300 }),
    admitted_on: b.admitted_on ? date(b.admitted_on, "Date of admission") : "",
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

/* The student's own number, made inside the database so two people adding students at once can never get the same one. */
const enrolmentNo = async (q, schoolId, joined) => (await one(q, `SELECT ${SCHEMA}.next_enrolment($1::int, $2::text) AS no`, [schoolId, joined || today()])).no;

/* A school that has set a prefix gets the next number by itself when the admission number is left empty. */
async function nextAdmissionNo(q, schoolId) {
  for (let tries = 0; tries < 50; tries++) {
    const s = await one(q, "UPDATE schools SET admission_last = admission_last + 1 WHERE id=$1 AND admission_prefix <> '' RETURNING admission_prefix, admission_last", [schoolId]);
    if (!s) return "";
    const no = s.admission_prefix + String(s.admission_last).padStart(4, "0");
    if (!(await one(q, "SELECT 1 FROM students WHERE school_id=$1 AND lower(admission_no)=lower($2)", [schoolId, no]))) return no;
  }
  return "";
}

export async function createStudent(q, user, body) {
  const f = studentFields(body);
  if (!f.admission_no && f.status !== "applicant") f.admission_no = await nextAdmissionNo(q, user.school_id);
  if (!f.admitted_on && f.status === "active") f.admitted_on = today(); // needed later for a transfer certificate
  const duplicate = await findDuplicate(q, user.school_id, f);
  if (duplicate) throw new ApiError(409, `${duplicate.name} is already in Students with the same ${duplicate.by === "admission_no" ? "admission number" : "name, class and phone"}.`);
  const enrolment = f.status === "applicant" ? "" : await enrolmentNo(q, user.school_id, f.admitted_on);
  const { id } = await one(q, `INSERT INTO students (school_id, ${FIELDS.join(", ")}, active, share_token, enrolment_no)
    VALUES (${Array.from({ length: FIELDS.length + 4 }, (_, i) => `$${i + 1}`).join(",")}) RETURNING id`,
    [user.school_id, ...FIELDS.map((k) => f[k]), f.status === "active", token(), enrolment]);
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
  // An applicant who is taken in gets a number then. Once given, a number never changes.
  if (!current.enrolment_no && f.status !== "applicant") await q("UPDATE students SET enrolment_no=$1 WHERE id=$2", [await enrolmentNo(q, user.school_id, f.admitted_on), id]);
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
      const keep = ["id", "name", "cls", "section", "parent", "phone", "active", "balance", "overdue", "daysLate", "oldestDue", "enrolment_no", "photo_id"];
      return res.json(list.filter((s) => s.balance > 0).map((s) => Object.fromEntries(keep.map((k) => [k, s[k]]))));
    }
    // Teachers get their own classes only, with no fee or contact details.
    const mine = await teaches(db.query, req.user);
    const rows = await db.query("SELECT id, name, cls, section, parent, admission_no, enrolment_no, photo_id, status, active, medical FROM students WHERE school_id=$1 AND active ORDER BY cls, section, name", [req.user.school_id]);
    res.json(rows.filter(mine));
  });
  api.post("/students", async (req, res) => {
    // The student and their first fees are saved together, or neither is.
    const { id, fees } = await db.tx(async (q) => {
      if (req.body.fees) await lockSchool(q, req.user.school_id);
      const made = await createStudent(q, req.user, req.body);
      return { id: made, fees: await chargeStudent(q, req.user, made, req.body.fees) };
    });
    res.json({ id, fees, enrolment_no: (await one(db.query, "SELECT enrolment_no FROM students WHERE id=$1", [id])).enrolment_no });
  });
  /* Which transport route a student is on. Null takes them off transport. */
  api.put("/students/:id/route", async (req, res) => {
    const id = whole(req.params.id, "Student", { min: 1 });
    const routeId = req.body.route_id === null || req.body.route_id === "" ? null : whole(req.body.route_id, "Route", { min: 1 });
    if (routeId && !(await one(db.query, "SELECT 1 FROM routes WHERE id=$1 AND school_id=$2 AND active", [routeId, req.user.school_id]))) throw new ApiError(404, "Route not found.");
    const rows = await db.query("UPDATE students SET route_id=$1 WHERE id=$2 AND school_id=$3 RETURNING id", [routeId, id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "Student not found.");
    await audit(db.query, req.user, "student.route_changed", "student", id, { route: routeId });
    res.json({ ok: true });
  });
  api.put("/students/:id", async (req, res) => {
    const id = whole(req.params.id, "Student", { min: 1 });
    const { fees, ...body } = req.body;
    const charged = await db.tx(async (q) => {
      if (fees) await lockSchool(q, req.user.school_id);
      await updateStudent(q, req.user, id, body);
      return chargeStudent(q, req.user, id, fees);
    });
    res.json({ ok: true, fees: charged });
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
    // The file may write a class another way. "V" goes into the school's class 5, and does not make a second one beside it.
    const own = ownClass([...new Set((await db.query("SELECT cls FROM classes WHERE school_id=$1 UNION SELECT cls FROM students WHERE school_id=$1 AND active", [req.user.school_id])).map((c) => c.cls))]);
    const renamed = new Map();
    const parsed = rows.map((r, i) => {
      try {
        // Empty cells mean "no change" for a student who is already there.
        const filled = Object.fromEntries(Object.entries(r || {}).filter(([, v]) => v !== "" && v !== null));
        if (filled.dob) filled.dob = indianDate(filled.dob);
        if (filled.admitted_on) filled.admitted_on = indianDate(filled.admitted_on);
        if (filled.due_date) filled.due_date = indianDate(filled.due_date);
        if (filled.opening_due !== undefined) filled.opening_due = plainAmount(filled.opening_due);
        const said = className(filled.cls);
        const at = own(said, sectionName(filled.section));
        if (at) {
          if (at.cls.toLowerCase() !== said.toLowerCase()) renamed.set(said, at.section && !filled.section ? `${at.cls}-${at.section}` : at.cls);
          filled.cls = at.cls;
          if (at.section) filled.section = at.section;
        }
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
        add: planned.filter((p) => !p.existing).length, update: planned.filter((p) => p.existing).length, errors, renamed: [...renamed].slice(0, 20),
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
  /* Every class with its sections, and every subject in use, for the lists people pick from. A teacher gets the classes they teach.
     A subject used once, in an exam, the timetable, the syllabus or homework, is in the list from then on. */
  api.get("/lists", async (req, res) => {
    const sid = [req.user.school_id];
    const mine = req.user.role === "teacher" ? await teaches(db.query, req.user) : () => true;
    const classes = await db.query("SELECT cls, section FROM classes WHERE school_id=$1 UNION SELECT cls, section FROM students WHERE school_id=$1 AND active", sid);
    const names = await db.query(`SELECT name FROM subjects WHERE school_id=$1 UNION SELECT subject FROM exam_subjects WHERE school_id=$1 UNION SELECT subject FROM timetable WHERE school_id=$1
      UNION SELECT subject FROM topics WHERE school_id=$1 UNION SELECT subject FROM homework WHERE school_id=$1 AND NOT withdrawn UNION SELECT subject FROM subject_teachers WHERE school_id=$1`, sid);
    const order = (a, b) => a.localeCompare(b, undefined, { numeric: true });
    res.json({
      classes: classes.filter(mine).sort((a, b) => order(a.cls, b.cls) || order(a.section, b.section)),
      subjects: [...new Map(names.map((n) => [n.name.toLowerCase(), n.name])).values()].sort(order),
    });
  });
  api.get("/structure", async (req, res) => {
    const sid = [req.user.school_id];
    res.json({
      // Classes already used by students count too, so a school can start by importing.
      classes: await db.query(`SELECT cls, section, count(*) FILTER (WHERE student)::int AS students, bool_or(defined) AS defined, max(capacity)::int AS capacity FROM (
          SELECT cls, section, FALSE AS student, TRUE AS defined, capacity FROM classes WHERE school_id=$1
          UNION ALL SELECT cls, section, TRUE, FALSE, 0 FROM students WHERE school_id=$1 AND active) x
        GROUP BY cls, section ORDER BY cls, section`, sid),
      subjects: await db.query("SELECT id, name FROM subjects WHERE school_id=$1 ORDER BY name", sid),
    });
  });
  api.post("/classes", can("structure"), async (req, res) => {
    const cls = className(req.body.cls);
    const sections = String(req.body.sections ?? "").split(",").map((s) => sectionName(s));
    const capacity = whole(req.body.capacity || 0, "Seats", { max: 5000 });
    await db.tx(async (q) => {
      for (const section of new Set(sections)) {
        await q(`INSERT INTO classes (school_id, cls, section, capacity) VALUES ($1,$2,$3,$4)
          ON CONFLICT (school_id, cls, section) DO UPDATE SET capacity = CASE WHEN excluded.capacity > 0 THEN excluded.capacity ELSE classes.capacity END`, [req.user.school_id, cls, section, capacity]);
      }
      await audit(q, req.user, "class.added", "class", null, { cls, sections, capacity });
    });
    res.json({ ok: true });
  });
  /* How many seats a class and section has. Zero means no limit is kept. */
  api.put("/classes/capacity", can("structure"), async (req, res) => {
    const cls = className(req.body.cls);
    const section = sectionName(req.body.section);
    const capacity = whole(req.body.capacity || 0, "Seats", { max: 5000 });
    await db.query(`INSERT INTO classes (school_id, cls, section, capacity) VALUES ($1,$2,$3,$4)
      ON CONFLICT (school_id, cls, section) DO UPDATE SET capacity = excluded.capacity`, [req.user.school_id, cls, section, capacity]);
    await audit(db.query, req.user, "class.seats_changed", "class", null, { cls, section, capacity });
    res.json({ ok: true });
  });

  /*
   * A new academic year: every class moves to the class it is told to, in one step, so nobody is moved twice.
   * A class that moves to nothing has finished school: its students become "passed out". With dryRun it only counts.
   */
  api.post("/students/promote", can("structure"), async (req, res) => {
    const given = req.body.moves;
    if (!given || typeof given !== "object" || Array.isArray(given)) throw bad("Say where each class moves to.");
    const plan = new Map(Object.entries(given).map(([from, to]) => [className(from), String(to ?? "").trim() ? className(to) : ""]));
    const year = text(req.body.year, "Academic year", { required: false, max: 20 });
    const work = async (q, write) => {
      const students = await q(`SELECT id, cls FROM students WHERE school_id=$1 AND active ORDER BY id${write ? " FOR UPDATE" : ""}`, [req.user.school_id]);
      const missing = [...new Set(students.map((s) => s.cls))].filter((c) => !plan.has(c));
      if (missing.length) throw bad(`Say where these classes move to: ${missing.join(", ")}.`);
      const counts = new Map();
      for (const s of students) {
        const to = plan.get(s.cls);
        counts.set(`${s.cls}|${to}`, (counts.get(`${s.cls}|${to}`) || 0) + 1);
        if (!write || to === s.cls) continue;
        if (to) await q("UPDATE students SET cls=$1 WHERE id=$2", [to, s.id]);
        else await q("UPDATE students SET status='alumni', active=FALSE WHERE id=$1", [s.id]);
      }
      return [...counts].map(([key, n]) => { const [from, to] = key.split("|"); return { from, to, students: n }; });
    };
    if (req.body.dryRun) return res.json({ moves: await work(db.query, false) });
    const moves = await db.tx(async (q) => {
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [req.user.school_id]);
      const done = await work(q, true);
      if (year) await q("UPDATE schools SET academic_year=$1 WHERE id=$2", [year, req.user.school_id]);
      const total = (to) => done.filter(to).reduce((t, m) => t + m.students, 0);
      await audit(q, req.user, "students.promoted", "school", req.user.school_id, { moved: total((m) => m.to && m.to !== m.from), passed_out: total((m) => !m.to), stayed: total((m) => m.to === m.from), year });
      return done;
    });
    res.json({ moves });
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
    const users = await db.query("SELECT id, name, email, role, active, phone, qualification, salary FROM users WHERE school_id=$1 ORDER BY id", [req.user.school_id]);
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
      const { id } = await one(q, "INSERT INTO users (school_id, name, email, role, password_hash, phone, qualification) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
        [req.user.school_id, name, email, role, hash, phone(req.body.phone), text(req.body.qualification, "Qualification", { required: false, max: 120 })]);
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
  /* Phone and qualification together, from the staff list. */
  api.put("/users/:id/profile", can("setup"), async (req, res) => {
    const id = whole(req.params.id, "User", { min: 1 });
    const rows = await db.query("UPDATE users SET phone=$1, qualification=$2 WHERE id=$3 AND school_id=$4 RETURNING id",
      [phone(req.body.phone), text(req.body.qualification, "Qualification", { required: false, max: 120 }), id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "Login not found.");
    await audit(db.query, req.user, "user.profile_changed", "user", id);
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
