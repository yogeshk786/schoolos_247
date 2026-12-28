import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { today } from "../server/util.js";

/* The features the website promises: admission numbers, seats and promotion, notice reads, the attendance report, and attachments. */
async function start(t, env = {}) {
  const db = await openDb();
  const server = createApp({ db, env }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const client = () => {
    let cookie = "";
    const call = async (path, body, method = body ? "POST" : "GET") => {
      const res = await fetch(base + path, { method, headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    call.raw = async (path) => { const res = await fetch(base + path, { headers: { cookie } }); return { status: res.status, type: res.headers.get("content-type"), bytes: Buffer.from(await res.arrayBuffer()) }; };
    return call;
  };
  const owner = client();
  await owner("/signup", { school: "Green Valley", name: "Owner", email: "owner@example.test", password: "test-password-1" });
  const add = async (name, cls, phone, extra = {}) => (await owner("/students", { name, cls, section: "A", parent: `${name} parent`, phone, ...extra })).body.id;
  const staff = async (role, email, extra = {}) => {
    await owner("/users", { name: `${role} person`, email, role, password: "test-password-2", ...extra });
    const c = client();
    await c("/login", { email, password: "test-password-2" });
    return c;
  };
  const parentOf = async (id, phone) => {
    const g = (await owner(`/students/${id}`)).body.guardians[0];
    await owner(`/students/${id}/guardians/${g.id}/verify`, {});
    const code = (await owner(`/students/${id}/guardians/${g.id}/invite`, {})).body.code;
    const p = client();
    assert.equal((await p("/parent/activate", { phone, code, password: "test-parent-1" })).status, 200);
    return p;
  };
  return { db, base, client, owner, add, staff, parentOf };
}
const school = { name: "Green Valley", lang: "en" };
const pdf = (words = "a small test document") => ({ name: "note.pdf", mime: "application/pdf", data: Buffer.from(`%PDF-1.4\n${words}\n%%EOF\n`).toString("base64") });
const png = { name: "photo.png", mime: "image/png", data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]).toString("base64") };

test("admission numbers are given by themselves once the school sets a prefix", async (t) => {
  const s = await start(t);
  const before = await s.add("Asha", "5", "9800000001");
  assert.equal((await s.owner(`/students/${before}`)).body.student.admission_no, "", "nothing changes until a prefix is set");
  assert.equal((await s.owner("/school", { ...school, admission_prefix: "GV/26/", admission_next: 41 }, "PUT")).status, 200);
  assert.deepEqual([(await s.owner("/me")).body.school.admission_prefix, (await s.owner("/me")).body.school.admission_next], ["GV/26/", 41]);

  const a = await s.add("Ravi", "5", "9800000002");
  const own = await s.add("Neha", "5", "9800000003", { admission_no: "OLD-7" });
  // A number someone already typed by hand is skipped, never given twice.
  await s.add("Kabir", "6", "9800000004", { admission_no: "GV/26/0042" });
  const b = await s.add("Diya", "6", "9800000005");
  const no = async (id) => (await s.owner(`/students/${id}`)).body.student.admission_no;
  assert.deepEqual([await no(a), await no(own), await no(b)], ["GV/26/0041", "OLD-7", "GV/26/0043"]);

  // A child admitted from an enquiry gets the next number too.
  await s.owner("/leads", { child: "Ira", cls: "1", parent: "Kiran", phone: "9800000009", source: "Walk-in" });
  const lead = (await s.owner("/leads")).body[0].id;
  assert.equal((await s.owner(`/leads/${lead}`, { status: "admitted" }, "PUT")).status, 200);
  const ira = (await s.owner("/students")).body.find((x) => x.name === "Ira");
  assert.equal(ira.admission_no, "GV/26/0044");
  // Saving the other school settings leaves the numbering alone.
  await s.owner("/school", school, "PUT");
  assert.equal((await s.owner("/me")).body.school.admission_next, 45);
});

test("medical notes and staff qualifications are kept, and a teacher sees the notes for their own class only", async (t) => {
  const s = await start(t);
  const asha = await s.add("Asha", "5", "9800000001", { medical: "Allergic to peanuts. Carries an inhaler." });
  await s.add("Ravi", "6", "9800000002", { medical: "Wears glasses" });
  assert.equal((await s.owner(`/students/${asha}`)).body.student.medical, "Allergic to peanuts. Carries an inhaler.");
  assert.equal((await s.owner(`/students/${asha}`, { medical: "x".repeat(301) }, "PUT")).status, 400);

  const teacher = await s.staff("teacher", "t5@example.test", { classes: "5", qualification: "B.Ed, M.Sc Maths" });
  assert.deepEqual((await teacher("/students")).body.map((x) => [x.name, x.medical]), [["Asha", "Allergic to peanuts. Carries an inhaler."]]);
  const users = (await s.owner("/users")).body;
  const t5 = users.find((u) => u.email === "t5@example.test");
  assert.equal(t5.qualification, "B.Ed, M.Sc Maths");
  assert.equal((await s.owner(`/users/${t5.id}/profile`, { phone: "9811111111", qualification: "B.Ed" }, "PUT")).status, 200);
  assert.deepEqual((({ phone, qualification }) => [phone, qualification])((await s.owner("/users")).body.find((u) => u.id === t5.id)), ["919811111111", "B.Ed"]);
  assert.equal((await teacher(`/users/${t5.id}/profile`, { qualification: "PhD" }, "PUT")).status, 403);
});

test("seats are counted per class, and a new year moves every class up once", async (t) => {
  const s = await start(t);
  await s.add("Asha", "5", "9800000001");
  await s.add("Ravi", "5", "9800000002");
  await s.add("Neha", "6", "9800000003");
  const last = await s.add("Kabir", "10", "9800000004");
  await s.owner("/leads", { child: "Ira", cls: "5", parent: "Kiran", phone: "9800000009", source: "Walk-in" });

  assert.equal((await s.owner("/classes", { cls: "5", sections: "A, B", capacity: 2 })).status, 200);
  assert.equal((await s.owner("/classes/capacity", { cls: "6", section: "A", capacity: 40 }, "PUT")).status, 200);
  assert.equal((await s.owner("/classes/capacity", { cls: "6", section: "A", capacity: -1 }, "PUT")).status, 400);
  const five = (await s.owner("/structure")).body.classes.filter((c) => c.cls === "5").map((c) => [c.section, c.students, c.capacity]);
  assert.deepEqual(five, [["A", 2, 2], ["B", 0, 2]]);
  assert.deepEqual((await s.owner("/leads/report")).body.seats, [{ cls: "5", capacity: 4, students: 2, enquiries: 1 }, { cls: "6", capacity: 40, students: 1, enquiries: 0 }]);

  // Promotion: checked first, then done in one step.
  const office = await s.staff("staff", "office@example.test");
  assert.equal((await office("/students/promote", { moves: { 5: "6", 6: "7", 10: "" }, dryRun: true })).status, 403);
  const missing = await s.owner("/students/promote", { moves: { 5: "6" }, dryRun: true });
  assert.deepEqual([missing.status, /6, 10|10, 6/.test(missing.body.error)], [400, true]);
  const plan = { 5: "6", 6: "7", 10: "" };
  const preview = (await s.owner("/students/promote", { moves: plan, dryRun: true })).body.moves;
  assert.deepEqual(preview.sort((a, b) => a.from.localeCompare(b.from, undefined, { numeric: true })), [{ from: "5", to: "6", students: 2 }, { from: "6", to: "7", students: 1 }, { from: "10", to: "", students: 1 }]);
  assert.deepEqual((await s.owner("/students")).body.map((x) => x.cls).sort(), ["10", "5", "5", "6"], "a check changes nothing");

  assert.equal((await s.owner("/students/promote", { moves: plan, year: "2027-28" })).status, 200);
  const after = (await s.owner("/students")).body;
  // Nobody is moved twice: class 5 is now 6, and the old class 6 is 7.
  assert.deepEqual(after.map((x) => [x.name, x.cls, x.status]).sort(), [["Asha", "6", "active"], ["Kabir", "10", "alumni"], ["Neha", "7", "active"], ["Ravi", "6", "active"]]);
  assert.equal(after.find((x) => x.id === last).active, false);
  assert.equal((await s.owner("/me")).body.school.academic_year, "2027-28");
  assert.ok((await s.owner("/audit")).body.some((a) => a.action === "students.promoted" && /"moved":3/.test(a.detail) && /"passed_out":1/.test(a.detail)));
});

test("the school sees which parents have read a notice, and an urgent notice is written to parents at once", async (t) => {
  const s = await start(t);
  const asha = await s.add("Asha", "5", "9800000001");
  const ravi = await s.add("Ravi", "6", "9800000002");
  await s.add("Neha", "6", "9800000003");
  const mum = await s.parentOf(asha, "9800000001");
  const dad = await s.parentOf(ravi, "9800000002");

  const made = await s.owner("/notices", { title: "Sports day", body: "Sports day is on Friday." });
  assert.deepEqual([made.status, made.body.messages], [200, 0]);
  await s.owner("/notices", { title: "Class 6 trip", body: "Bring a water bottle.", audience: "6" });
  let list = (await s.owner("/notices")).body;
  assert.deepEqual(list.map((n) => [n.title, n.parents, n.read]), [["Class 6 trip", 1, 0], ["Sports day", 2, 0]]);

  // Asha's mother opens Notices: she sees only the notice for everyone, and it is marked read for her alone.
  assert.deepEqual((await mum(`/parent/children/${asha}`)).body.notices.map((n) => [n.title, n.read]), [["Sports day", false]]);
  assert.deepEqual((await mum("/parent/notices/read", {})).body, { ok: true, read: 1 });
  await mum("/parent/notices/read", {});
  assert.deepEqual((await mum(`/parent/children/${asha}`)).body.notices.map((n) => n.read), [true]);
  list = (await s.owner("/notices")).body;
  assert.deepEqual(list.map((n) => [n.title, n.parents, n.read]), [["Class 6 trip", 1, 0], ["Sports day", 2, 1]]);
  const readers = (await s.owner(`/notices/${made.body.id}/readers`)).body;
  assert.deepEqual(readers.map((r) => [r.name, r.children, Boolean(r.read_at)]), [["Ravi parent", ["Ravi (6-A)"], false], ["Asha parent", ["Asha (5-A)"], true]]);
  const office = await s.staff("staff", "office@example.test");
  assert.equal((await office(`/notices/${made.body.id}/readers`)).status, 403);

  // Urgent: one message is written for every phone number straight away, and parents see it first.
  const urgent = await s.owner("/notices", { title: "School closed tomorrow", body: "Heavy rain. School is closed on Tuesday.", urgent: true });
  assert.deepEqual([urgent.status, urgent.body.messages], [200, 3]);
  const sent = (await s.owner("/messages")).body.filter((m) => m.kind === "urgent");
  assert.equal(sent.length, 3);
  assert.match(sent[0].body, /^URGENT from Green Valley\nSchool closed tomorrow\nHeavy rain/);
  assert.deepEqual((await dad(`/parent/children/${ravi}`)).body.notices.map((n) => [n.title, n.urgent]), [["School closed tomorrow", true], ["Class 6 trip", false], ["Sports day", false]]);
  assert.match((await dad("/parent/me")).body.notifications[0].title, /^URGENT: School closed tomorrow/);
});

test("the month's attendance shows who is short, and a class teacher decides leave for their own class", async (t) => {
  const s = await start(t);
  const asha = await s.add("Asha", "5", "9800000001");
  const ravi = await s.add("Ravi", "5", "9800000002");
  const neha = await s.add("Neha", "6", "9800000003");
  const month = today().slice(0, 7);
  // Six days this month, put in directly: Asha present on all six; Ravi present 2, absent 3, excused 1; Neha present 4 (one late), absent 2.
  // Kabir has a single absent day: too few days to call it a shortage.
  const kabir = await s.add("Kabir", "6", "9800000004");
  const day = (n) => `${month}-0${n}`;
  const put = (id, n, status) => s.db.query("INSERT INTO attendance (school_id, student_id, date, present, status) VALUES (1,$1,$2,$3,$4)", [id, day(n), status === "present" || status === "late", status]);
  for (const n of [1, 2, 3, 4, 5, 6]) await put(asha, n, "present");
  for (const [n, st] of [[1, "present"], [2, "absent"], [3, "absent"], [4, "excused"], [5, "absent"], [6, "present"]]) await put(ravi, n, st);
  for (const [n, st] of [[1, "present"], [2, "late"], [3, "present"], [4, "absent"], [5, "present"], [6, "absent"]]) await put(neha, n, st);
  await put(kabir, 1, "absent");

  const report = (await s.owner(`/attendance/report?month=${month}`)).body;
  assert.deepEqual([report.month, report.minimum, report.enough], [month, 75, 5]);
  // Ravi's excused day is not counted against him: 2 of 5 is 40%. Kabir is at 0% but has only one marked day, so he is not listed as short.
  assert.deepEqual(report.students.map((x) => [x.name, x.present, x.absent, x.excused, x.percent, x.short]),
    [["Asha", 6, 0, 0, 100, false], ["Ravi", 2, 3, 1, 40, true], ["Kabir", 0, 1, 0, 0, false], ["Neha", 4, 2, 0, 67, true]]);
  await s.owner("/school", { ...school, attendance_minimum: 50 }, "PUT");
  assert.deepEqual((await s.owner(`/attendance/report?month=${month}`)).body.students.filter((x) => x.short).map((x) => x.name), ["Ravi"]);
  assert.equal((await s.owner("/attendance/report?month=2020-13")).body.month, month, "a wrong month falls back to this one");

  const teacher = await s.staff("teacher", "t5@example.test", { classes: "5" });
  assert.deepEqual((await teacher(`/attendance/report?month=${month}`)).body.students.map((x) => x.name), ["Asha", "Ravi"]);

  // Leave: the class 5 teacher sees and decides class 5 only.
  await s.owner("/leave", { student_id: asha, from_date: "2099-01-05", reason: "Wedding" });
  await s.owner("/leave", { student_id: neha, from_date: "2099-01-05", reason: "Travel" });
  const mine = (await teacher("/leave")).body;
  assert.deepEqual(mine.map((l) => l.name), ["Asha"]);
  const nehas = (await s.owner("/leave")).body.find((l) => l.name === "Neha").id;
  assert.equal((await teacher(`/leave/${nehas}/decide`, { status: "approved" })).status, 403);
  assert.equal((await teacher(`/leave/${mine[0].id}/decide`, { status: "approved", note: "Enjoy" })).status, 200);
  assert.deepEqual((({ status, decision_note, decided_by }) => [status, decision_note, decided_by])((await s.owner("/leave")).body.find((l) => l.name === "Asha")), ["approved", "Enjoy", "teacher person"]);
  assert.equal((await teacher("/leave", { student_id: asha, from_date: "2099-02-05", reason: "x" })).status, 403, "teachers decide, the office records");
});

test("documents are kept with a student, and only real small PDFs and pictures are taken", async (t) => {
  const s = await start(t);
  const asha = await s.add("Asha", "5", "9800000001");
  const up = (file, extra = {}) => s.owner("/files", { kind: "student", ref_id: asha, label: "Birth certificate", file, ...extra });
  const first = await up(pdf());
  assert.deepEqual([first.status, first.body.name], [200, "note.pdf"]);
  assert.equal((await up(png, { label: "Photo" })).status, 200);
  const docs = (await s.owner(`/students/${asha}`)).body.documents;
  assert.deepEqual(docs.map((d) => [d.label, d.name]), [["Birth certificate", "note.pdf"], ["Photo", "photo.png"]]);
  const got = await s.owner.raw(`/files/${first.body.id}`);
  assert.deepEqual([got.status, got.type, got.bytes.toString()], [200, "application/pdf", "%PDF-1.4\na small test document\n%%EOF\n"]);

  // Refused: a type that is not allowed, a file renamed to look like a PDF, an empty file, and one that is too large.
  for (const [file, why] of [[{ ...pdf(), mime: "text/html", name: "page.html" }, /PDF or a picture/], [{ name: "fake.pdf", mime: "application/pdf", data: Buffer.from("<html>this is not a pdf</html>").toString("base64") }, /not a real/],
    [{ name: "empty.pdf", mime: "application/pdf", data: "" }, /could not be read/], [{ name: "big.pdf", mime: "application/pdf", data: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(1_300_100, 65)]).toString("base64") }, /too large/]]) {
    const r = await up(file);
    assert.deepEqual([r.status, why.test(r.body.error)], [400, true], file.name);
  }
  assert.equal((await s.owner("/files", { kind: "student", ref_id: 999, file: pdf() })).status, 404);
  assert.equal((await s.owner("/files", { kind: "secret", ref_id: asha, file: pdf() })).status, 400);

  // Not for teachers, not for another school, not without signing in.
  const teacher = await s.staff("teacher", "t5@example.test", { classes: "5" });
  assert.deepEqual([(await teacher.raw(`/files/${first.body.id}`)).status, (await teacher(`/files?kind=student&ref_id=${asha}`)).status, (await teacher("/files", { kind: "student", ref_id: asha, file: pdf() })).status], [403, 403, 403]);
  const other = s.client();
  await other("/signup", { school: "Other School", name: "Other", email: "other@example.test", password: "test-password-1" });
  assert.deepEqual([(await other.raw(`/files/${first.body.id}`)).status, (await other(`/files?kind=student&ref_id=${asha}`)).status], [404, 404]);
  assert.equal((await s.client().raw(`/files/${first.body.id}`)).status, 401);

  // Removing one is recorded.
  assert.equal((await s.owner(`/files/${first.body.id}/delete`, {})).status, 200);
  assert.deepEqual((await s.owner(`/students/${asha}`)).body.documents.map((d) => d.name), ["photo.png"]);
  assert.deepEqual((await s.owner("/audit")).body.filter((a) => a.action.startsWith("file.")).map((a) => a.action), ["file.removed", "file.added", "file.added"]);
});

test("a parent attaches a note to a leave request, and opens only the files meant for their child", async (t) => {
  const s = await start(t, { FILE_QUOTA_MB: "1" });
  const asha = await s.add("Asha", "5", "9800000001");
  const neha = await s.add("Neha", "6", "9800000003");
  const mum = await s.parentOf(asha, "9800000001");
  const nehasDad = await s.parentOf(neha, "9800000003");

  // Leave with a medical note from the parent.
  const asked = await mum(`/parent/children/${asha}/leave`, { from_date: "2099-03-01", reason: "Fever", file: pdf("doctor's note") });
  assert.equal(asked.status, 200);
  assert.equal((await mum(`/parent/children/${asha}/leave`, { from_date: "2099-04-01", reason: "Fever", file: { ...pdf(), mime: "application/zip" } })).status, 400);
  const leave = (await s.owner("/leave")).body[0];
  assert.deepEqual([leave.by_parent, leave.files.map((f) => f.name)], [true, ["note.pdf"]]);
  assert.equal((await s.owner.raw(`/files/${leave.files[0].id}`)).bytes.toString(), "%PDF-1.4\ndoctor's note\n%%EOF\n");
  const hers = (await mum(`/parent/children/${asha}`)).body.leave[0].files[0].id;
  assert.equal((await mum.raw(`/parent/files/${hers}`)).status, 200);
  assert.equal((await nehasDad.raw(`/parent/files/${hers}`)).status, 404, "another family's note");

  // Homework for class 5 with a worksheet from the class teacher; a notice for class 6 with a circular.
  const teacher = await s.staff("teacher", "t5@example.test", { classes: "5" });
  const hw = (await teacher("/homework", { cls: "5", subject: "Maths", title: "Fractions", due_date: "2099-03-10" })).body.id;
  const sheet = await teacher("/files", { kind: "homework", ref_id: hw, file: pdf("worksheet") });
  assert.equal(sheet.status, 200);
  const six = (await s.owner("/homework", { cls: "6", subject: "Science", title: "Plants", due_date: "2099-03-10" })).body.id;
  assert.equal((await teacher("/files", { kind: "homework", ref_id: six, file: pdf() })).status, 403, "not this teacher's class");
  assert.deepEqual((await teacher("/homework")).body.map((h) => [h.title, h.files.map((f) => f.name)]), [["Fractions", ["note.pdf"]]]);
  const notice = (await s.owner("/notices", { title: "Trip", body: "Class 6 trip.", audience: "6" })).body.id;
  const circular = (await s.owner("/files", { kind: "notice", ref_id: notice, file: png })).body.id;
  const office = await s.staff("staff", "office@example.test");
  assert.deepEqual([(await office("/files", { kind: "notice", ref_id: notice, file: png })).status, (await office.raw(`/files/${circular}`)).status], [403, 200]);

  // Each parent sees, and can open, only what is for their own child's class.
  assert.deepEqual((await mum(`/parent/children/${asha}`)).body.homework.map((h) => h.files.map((f) => f.name)), [["note.pdf"]]);
  assert.deepEqual([(await mum.raw(`/parent/files/${sheet.body.id}`)).status, (await mum.raw(`/parent/files/${circular}`)).status], [200, 404]);
  assert.deepEqual((await nehasDad(`/parent/children/${neha}`)).body.notices.map((n) => n.files.map((f) => f.name)), [["photo.png"]]);
  assert.deepEqual([(await nehasDad.raw(`/parent/files/${circular}`)).status, (await nehasDad.raw(`/parent/files/${sheet.body.id}`)).status], [200, 404]);
  assert.equal((await s.client().raw(`/parent/files/${circular}`)).status, 401);

  // A record holds only a few files, and the school has a total limit (1 MB in this test).
  await teacher("/files", { kind: "homework", ref_id: hw, file: pdf("two") });
  await teacher("/files", { kind: "homework", ref_id: hw, file: pdf("three") });
  assert.match((await teacher("/files", { kind: "homework", ref_id: hw, file: pdf("four") })).body.error, /already has 3 files/);
  const large = { name: "scan.pdf", mime: "application/pdf", data: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(600_000, 65)]).toString("base64") };
  assert.equal((await s.owner("/files", { kind: "student", ref_id: asha, file: large })).status, 200);
  const full = await s.owner("/files", { kind: "student", ref_id: neha, file: large });
  assert.deepEqual([full.status, /file space is full/.test(full.body.error)], [409, true]);
});
