import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

test("pending marks are chased, and report cards come only after publishing", async (t) => {
  const db = await openDb();
  const server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const client = () => {
    let cookie = "";
    return async (path, body, method = body ? "POST" : "GET") => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: res.status, body: await res.json() };
    };
  };
  const owner = client();
  await owner("/signup", { school: "Exam School", name: "Owner", email: "exam@example.test", password: "test-password-1" });
  const add = async (name, section) => (await owner("/students", { name, cls: "5", section, parent: `${name} parent` })).body.id;
  const [a, b] = [await add("Asha", "A"), await add("Bina", "A")];
  await owner("/users", { name: "Mrs Rao", email: "rao@example.test", role: "teacher", classes: "5-A", password: "test-password-2" });
  await owner("/users", { name: "Mr Sen", email: "sen@example.test", role: "teacher", classes: "5-B", password: "test-password-3" });
  await owner("/attendance", { date: "2026-04-10", records: { [a]: "present" } });
  await owner("/attendance", { date: "2026-03-10", records: { [a]: "absent" } });
  await owner("/exams", { name: "Half yearly", cls: "5", section: "A", date: "2026-10-01", subjects: "Maths:50, English:50" });
  await owner("/exams", { name: "Not held yet", cls: "5", section: "A", date: "2099-01-01", subjects: "Maths:50" });
  const exam = (await owner("/exams")).body.find((e) => e.name === "Half yearly").id;

  let [pending, ...rest] = (await owner("/exams/pending")).body;
  assert.deepEqual([rest.length, pending.missing, pending.subjects, pending.teachers], [0, 4, ["English", "Maths"], ["Mrs Rao"]]);
  assert.equal((await owner("/today")).body.exams[0].missing, 4);
  assert.equal((await owner(`/exams/${exam}/report-cards`)).status, 400, "not before publishing");

  const rao = client();
  await rao("/login", { email: "rao@example.test", password: "test-password-2" });
  assert.equal((await rao("/exams/pending")).body.length, 1);
  await rao(`/exams/${exam}/marks`, { marks: [{ student_id: a, subject: "Maths", score: "45" }, { student_id: a, subject: "English", score: "40" },
    { student_id: b, subject: "Maths", score: "AB" }, { student_id: b, subject: "English", score: "20" }] }, "PUT");
  assert.equal((await owner("/exams/pending")).body[0].missing, 0, "ready to publish");
  await owner(`/exams/${exam}/publish`, {});
  assert.deepEqual((await owner("/exams/pending")).body, []);

  const { cards, since } = (await rao(`/exams/${exam}/report-cards`)).body;
  assert.equal(since, "2026-04-01");
  assert.deepEqual(cards.map((c) => [c.name, c.total, c.max, c.percent]), [["Asha", 85, 100, 85], ["Bina", 20, 100, 20]]);
  assert.deepEqual(cards[0].attendance, { present: 1, days: 1 }, "last school year is not counted");
  assert.equal(cards[1].subjects.find((s) => s.subject === "Maths").absent, true);

  const sen = client();
  await sen("/login", { email: "sen@example.test", password: "test-password-3" });
  assert.equal((await sen(`/exams/${exam}/report-cards`)).status, 404, "another class's teacher");
  const other = client();
  await other("/signup", { school: "Other", name: "O", email: "o@example.test", password: "test-password-4" });
  assert.equal((await other(`/exams/${exam}/report-cards`)).status, 404);
});

test("subject teachers type and are chased for their own subject; one exam covers many classes", async (t) => {
  const db = await openDb();
  const server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const client = () => {
    let cookie = "";
    return async (path, body, method = body ? "POST" : "GET") => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: res.status, body: await res.json() };
    };
  };
  const owner = client();
  await owner("/signup", { school: "Subject School", name: "Owner", email: "sub@example.test", password: "test-password-1" });
  const add = async (name, cls, section) => (await owner("/students", { name, cls, section, parent: `${name} parent` })).body.id;
  const [a, b, c] = [await add("Asha", "5", "A"), await add("Bina", "5", "B"), await add("Chetan", "6", "")];
  for (const [name, classes, n] of [["Mrs Rao", "5-B", 2], ["Mr Sen", "6", 3], ["Ms Das", "6", 4]]) {
    await owner("/users", { name, email: `t${n}@example.test`, role: "teacher", classes, password: `test-password-${n}` });
  }
  const signIn = async (n) => { const who = client(); await who("/login", { email: `t${n}@example.test`, password: `test-password-${n}` }); return who; };
  const rao = await signIn(2);
  const ids = Object.fromEntries((await owner("/subject-teachers")).body.teachers.map((x) => [x.name, x.id]));

  const exam = { name: "Term 2", date: "2026-10-01", subjects: "Maths:50, English:50", classes: [{ cls: "5" }, { cls: "6" }] };
  assert.equal((await owner("/exams", exam)).body.created, 2);
  assert.equal((await owner("/exams", exam)).status, 409, "not twice");
  const five = (await owner("/exams")).body.find((e) => e.cls === "5").id;

  // Mrs Rao teaches Maths to all of class 5, while being class teacher of 5-B only.
  assert.equal((await rao("/subject-teachers", { user_id: ids["Mrs Rao"], subject: "Maths", cls: "5" })).status, 403);
  await owner("/subject-teachers", { user_id: ids["Mr Sen"], subject: "Maths", cls: "5" });
  await owner("/subject-teachers", { user_id: ids["Mrs Rao"], subject: "maths", classes: [{ cls: "5" }] });
  assert.deepEqual((await owner("/subject-teachers")).body.list.map((x) => x.name), ["Mrs Rao"], "the newer teacher replaces the earlier one");

  const gaps = (await owner("/today")).body.exams.find((e) => e.id === five).gaps;
  assert.deepEqual(gaps.map((g) => [g.subject, g.n, g.teachers]), [["English", 2, ["Mrs Rao"]], ["Maths", 2, ["Mrs Rao"]]]);

  const sheet = (await rao(`/exams/${five}`)).body;
  assert.deepEqual(sheet.students.map((s) => [s.name, s.subjects]), [["Asha", ["Maths"]], ["Bina", ["English", "Maths"]]]);
  const put = (student_id, subject) => rao(`/exams/${five}/marks`, { marks: [{ student_id, subject, score: "30" }] }, "PUT");
  assert.equal((await put(a, "Maths")).status, 200);
  assert.equal((await put(a, "English")).status, 403, "not her subject for 5-A");
  assert.equal((await put(b, "English")).status, 200, "her own class");
  assert.equal((await put(c, "Maths")).status, 400, "not in this exam");

  const das = await signIn(4);
  assert.equal((await das(`/exams/${five}`)).status, 404, "nothing to do with class 5");
  assert.equal((await das("/subject-teachers")).status, 403);
});

test("date sheet: one per class or shared, no two papers at once, then hall tickets and the parent view", async (t) => {
  const db = await openDb();
  const server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const client = () => {
    let cookie = "";
    return async (path, body, method = body ? "POST" : "GET") => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: res.status, body: await res.json() };
    };
  };
  const owner = client();
  await owner("/signup", { school: "Sheet School", name: "Owner", email: "sheet@example.test", password: "test-password-1" });
  const kid = (await owner("/students", { name: "Asha", cls: "5", parent: "Mr P", phone: "5000000301" })).body.id;
  await owner("/students", { name: "Chetan", cls: "6", parent: "Mr Q" });
  await owner("/exams", { name: "Annual", date: "2099-03-01", subjects: "Maths:100, English:100", classes: [{ cls: "5" }, { cls: "6" }] });
  const [five, six] = (await owner("/exams")).body.sort((x, y) => x.cls.localeCompare(y.cls)).map((e) => e.id);
  assert.equal((await owner(`/exams/${five}/hall-tickets`)).status, 400, "no date sheet yet");

  const save = (papers, all = true, id = five) => owner(`/exams/${id}/schedule`, { papers, all }, "PUT");
  const paper = (subject, date, start = "", end = "") => ({ subject, date, start, end });
  assert.equal((await save([paper("Maths", "2099-03-02"), paper("English", "2099-03-02")])).status, 400, "same day needs times");
  assert.equal((await save([paper("Maths", "2099-03-02", "09:00", "12:00"), paper("English", "2099-03-02", "11:00", "13:00")])).status, 400, "overlap");
  assert.equal((await save([paper("Maths", "2099-03-02", "12:00", "09:00")])).status, 400);
  assert.equal((await owner(`/exams/${five}/schedule`)).body.papers.every((p) => !p.paper_date), true, "a refused sheet saves nothing");
  const good = [paper("Maths", "2099-03-02", "09:00", "12:00"), paper("English", "2099-03-03", "09:00", "12:00")];
  assert.equal((await save(good)).body.classes, 2);
  assert.equal((await save(good)).body.classes, 0, "nothing changed");
  assert.equal((await save([paper("Maths", "2099-03-05", "09:00", "12:00")], false, six)).body.classes, 1, "one class can differ");
  assert.equal((await owner(`/exams/${five}/schedule`)).body.papers[0].paper_date, "2099-03-02");
  assert.deepEqual((await owner("/exams")).body.map((e) => e.scheduled), [2, 2]);

  const tickets = (await owner(`/exams/${five}/hall-tickets`)).body;
  assert.deepEqual([tickets.students.map((s) => s.name), tickets.papers.map((p) => p.subject)], [["Asha"], ["Maths", "English"]]);

  // The parent of a class 5 child sees class 5's sheet only, and is told about it.
  const g = (await owner(`/students/${kid}`)).body.guardians[0];
  await owner(`/students/${kid}/guardians/${g.id}/verify`, {});
  const code = (await owner(`/students/${kid}/guardians/${g.id}/invite`, {})).body.code;
  const parent = client();
  await parent("/parent/activate", { phone: "5000000301", code, password: "test-parent-1" });
  const seen = (await parent(`/parent/children/${kid}`)).body.datesheet;
  assert.deepEqual(seen.map((e) => [e.name, e.papers.map((p) => p.paper_date)]), [["Annual", ["2099-03-02", "2099-03-03"]]]);
  await save([paper("English", "2099-03-04", "09:00", "12:00")], false);
  assert.match((await parent("/parent/me")).body.notifications[0].title, /date sheet/);

  await owner("/users", { name: "T", email: "t@example.test", role: "teacher", classes: "6", password: "test-password-2" });
  const teacher = client();
  await teacher("/login", { email: "t@example.test", password: "test-password-2" });
  assert.equal((await teacher(`/exams/${six}/schedule`, { papers: good, all: false }, "PUT")).status, 403);
  assert.equal((await teacher(`/exams/${six}/hall-tickets`)).status, 200);
  assert.equal((await teacher(`/exams/${five}/hall-tickets`)).status, 404);
});

test("a parent gets the same report card as the school prints, only after publishing", async (t) => {
  const db = await openDb();
  const server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const client = () => {
    let cookie = "";
    return async (path, body, method = body ? "POST" : "GET") => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: res.status, body: await res.json() };
    };
  };
  const owner = client();
  await owner("/signup", { school: "Card School", name: "Owner", email: "card@example.test", password: "test-password-1" });
  const kid = (await owner("/students", { name: "Asha", cls: "5", parent: "Mr P", phone: "5000000401", admission_no: "A-1" })).body.id;
  await owner("/attendance", { date: "2026-06-01", records: { [kid]: "present" } });
  await owner("/attendance", { date: "2026-06-02", records: { [kid]: "absent" } });
  await owner("/exams", { name: "Half yearly", cls: "5", date: "2026-10-01", subjects: "Maths:50, English:50" });
  const exam = (await owner("/exams")).body[0].id;
  await owner(`/exams/${exam}/marks`, { marks: [{ student_id: kid, subject: "Maths", score: "40" }, { student_id: kid, subject: "English", score: "AB" }] }, "PUT");
  const sheet = (await owner(`/exams/${exam}`)).body;
  assert.deepEqual([sheet.full, sheet.scale.at(-1).min], [true, 0]);

  const g = (await owner(`/students/${kid}`)).body.guardians[0];
  await owner(`/students/${kid}/guardians/${g.id}/verify`, {});
  const code = (await owner(`/students/${kid}/guardians/${g.id}/invite`, {})).body.code;
  const parent = client();
  await parent("/parent/activate", { phone: "5000000401", code, password: "test-parent-1" });
  assert.deepEqual((await parent(`/parent/children/${kid}`)).body.results, [], "nothing before the principal publishes");
  await owner(`/exams/${exam}/publish`, {});
  const seen = (await parent(`/parent/children/${kid}`)).body;
  const printed = (await owner(`/exams/${exam}/report-cards`)).body.cards[0];
  const r = seen.results[0];
  assert.deepEqual([r.total, r.max, r.percent, r.grade, r.attendance, r.since], [printed.total, printed.max, printed.percent, printed.grade, printed.attendance, "2026-04-01"]);
  assert.deepEqual([r.total, r.attendance, seen.student], [40, { days: 2, present: 1 }, { parent: "Mr P", admission_no: "A-1", enrolment_no: printed.enrolment_no }]);
  assert.match(printed.enrolment_no, /^\d{7}$/);
});
