/* A student's own number, photo and results, and where they sit in an exam. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { openDb } from "../server/local-db.js";
import { openEmbedded } from "../server/db.js";
import { createApp } from "../server/app.js";
import { arrange, clashes, seatsIn } from "../server/seating.js";
import { today } from "../server/util.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const photo = { name: "asha.png", mime: "image/png", data: PNG };
/* The check digit, worked out here a second time and in another way, so the database's sum is really tested. */
const luhnOk = (no) => [...no].reverse().reduce((t, c, i) => t + (i % 2 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][Number(c)] : Number(c)), 0) % 10 === 0;
const schoolYear = (iso) => String(Number(iso.slice(0, 4)) - (Number(iso.slice(5, 7)) < 4 ? 1 : 0)).slice(2);

async function start(t) {
  const db = await openDb();
  const server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const person = () => {
    let cookie = "";
    return async (path, body, method = body ? "POST" : "GET") => {
      const res = await fetch(base + path, { method, headers: { cookie, "Content-Type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body || {}) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      const type = res.headers.get("content-type") || "";
      return { status: res.status, type, cache: res.headers.get("cache-control"), body: type.includes("json") ? await res.json().catch(() => null) : Buffer.from(await res.arrayBuffer()) };
    };
  };
  const owner = person();
  await owner("/signup", { school: "Profile School", name: "Owner", email: "owner@example.test", password: "test-password-1" });
  const login = async (role, name, classes) => {
    await owner("/users", { name, email: `${name.toLowerCase()}@example.test`, password: "test-password-2", role, classes });
    const p = person();
    await p("/login", { email: `${name.toLowerCase()}@example.test`, password: "test-password-2" });
    return p;
  };
  return { db, owner, person, login };
}
const kid = (name, cls, n, more = {}) => ({ name, cls, section: "A", parent: `${name}'s parent`, phone: `98000${String(n).padStart(5, "0")}`, ...more });

test("every student gets an enrolment number of their own that nobody types or changes", async (t) => {
  const s = await start(t);
  const yy = schoolYear(today());
  const first = (await s.owner("/students", kid("Asha", "5", 1))).body;
  assert.match(first.enrolment_no, new RegExp(`^${yy}0001\\d$`), "the school year, then 0001, then the check digit");
  assert.ok(luhnOk(first.enrolment_no));
  // One typed in is ignored: numbers come only from the school's own count.
  const second = (await s.owner("/students", kid("Ravi", "5", 2, { enrolment_no: "999" }))).body;
  assert.equal(second.enrolment_no.slice(0, 6), `${yy}0002`);
  await s.owner(`/students/${second.id}`, { name: "Ravi Kumar", enrolment_no: "12345" }, "PUT");
  assert.equal((await s.owner(`/students/${second.id}`)).body.student.enrolment_no, second.enrolment_no, "nor can it be changed");
  // A child who joined earlier is counted in the year they joined. March belongs to the school year that began the April before.
  assert.equal((await s.owner("/students", kid("Neha", "8", 3, { admitted_on: "2021-07-01" }))).body.enrolment_no.slice(0, 6), "210001");
  assert.equal((await s.owner("/students", kid("Om", "8", 4, { admitted_on: "2022-03-31" }))).body.enrolment_no.slice(0, 6), "210002");
  assert.equal((await s.owner("/students", kid("Ira", "8", 5, { admitted_on: "2022-04-01" }))).body.enrolment_no.slice(0, 6), "220001");
  // An applicant has none until they are taken in.
  const applicant = (await s.owner("/students", kid("Dev", "1", 6, { status: "applicant" }))).body;
  assert.equal(applicant.enrolment_no, "");
  await s.owner(`/students/${applicant.id}`, { status: "active" }, "PUT");
  assert.equal((await s.owner(`/students/${applicant.id}`)).body.student.enrolment_no.slice(0, 6), `${yy}0003`);
  // An imported list gets them too, and adding many at once never gives the same number twice.
  await s.owner("/students/import", { rows: [kid("Kabir", "6", 7), kid("Diya", "6", 8)] });
  await Promise.all(Array.from({ length: 8 }, (_, i) => s.owner("/students", kid(`Child ${i}`, "7", 20 + i))));
  const all = (await s.owner("/students")).body;
  assert.equal(new Set(all.map((x) => x.enrolment_no)).size, all.length);
  assert.ok(all.every((x) => luhnOk(x.enrolment_no)));
  // Another school counts from 1 again.
  const other = s.person();
  await other("/signup", { school: "Second School", name: "Other", email: "other@example.test", password: "test-password-1" });
  assert.equal((await other("/students", kid("Zoya", "5", 1))).body.enrolment_no, first.enrolment_no);
});

test("students from before the numbers get theirs when the app next starts, whatever is in their joining date", async (t) => {
  const lite = new PGlite();
  const db = await openEmbedded(lite);
  t.after(() => db.close());
  const [{ id: school }] = await db.query("INSERT INTO schools (name, slug) VALUES ('Old School', 'old-school') RETURNING id");
  // The third and fourth are typing slips for 2026. All of them once made the same number, which would have stopped the app from starting.
  const joined = ["2026-06-01", "2026-05-01", "1926-06-01", "0026-06-01", "0000-01-01", "", "not a date", "2026-13-45"];
  for (const [i, on] of joined.entries()) await db.query("INSERT INTO students (school_id, name, cls, parent, phone, admitted_on, share_token) VALUES ($1,$2,'5','','',$3,$4)", [school, `Old ${i}`, on, `old-${i}`]);
  await db.query("INSERT INTO students (school_id, name, cls, parent, phone, status, active, share_token) VALUES ($1,'Applicant','5','','','applicant',FALSE,'old-a')", [school]);
  await openEmbedded(lite);
  const read = () => db.query("SELECT name, admitted_on, enrolment_no FROM students WHERE school_id=$1 ORDER BY id", [school]);
  const rows = await read();
  const old = rows.slice(0, joined.length);
  assert.ok(old.every((s) => luhnOk(s.enrolment_no) && s.enrolment_no.length === 7), JSON.stringify(old));
  assert.equal(new Set(old.map((s) => s.enrolment_no)).size, old.length, "no two the same");
  assert.ok(old[1].enrolment_no < old[0].enrolment_no, "whoever joined first has the lower number");
  assert.equal(rows.at(-1).enrolment_no, "", "an applicant waits until admitted");
  await openEmbedded(lite);
  assert.deepEqual(await read(), rows, "starting again changes nothing");
});

test("a photo is kept with the student, and shown only to those who may see it", async (t) => {
  const s = await start(t);
  const asha = (await s.owner("/students", kid("Asha", "5", 1))).body.id;
  const rao = await s.login("teacher", "Rao", "5-A");
  const das = await s.login("teacher", "Das", "6-A");
  const office = await s.login("staff", "Farah");
  assert.equal((await rao(`/students/${asha}/photo`, { file: photo })).status, 403, "the office adds photos, not teachers");
  assert.equal((await office(`/students/${asha}/photo`, { file: { name: "a.pdf", mime: "application/pdf", data: Buffer.from("%PDF-1.4 not a photo at all").toString("base64") } })).status, 400);
  assert.equal((await office("/students/9999/photo", { file: photo })).status, 404);
  const added = await office(`/students/${asha}/photo`, { file: photo });
  assert.equal(added.status, 200);
  const list = (await s.owner("/students")).body;
  assert.equal(list[0].photo_id, added.body.photo_id);
  const shown = await s.owner(`/files/${added.body.photo_id}`);
  assert.deepEqual([shown.status, shown.type, shown.cache], [200, "image/png", "private, max-age=3600"]);
  assert.equal((await rao(`/files/${added.body.photo_id}`)).status, 200, "their own class teacher");
  assert.equal((await das(`/files/${added.body.photo_id}`)).status, 403);
  assert.equal((await rao("/students")).body[0].photo_id, added.body.photo_id);

  // The parent sees their own child's photo and number, and nobody else's.
  const family = async (id, tel) => {
    const g = (await s.owner(`/students/${id}`)).body.guardians[0];
    await s.owner(`/students/${id}/guardians/${g.id}/verify`, {});
    const p = s.person();
    await p("/parent/activate", { phone: tel, code: (await s.owner(`/students/${id}/guardians/${g.id}/invite`, {})).body.code, password: "test-parent-1" });
    return p;
  };
  const ravi = (await s.owner("/students", kid("Ravi", "6", 2))).body.id;
  const meena = await family(asha, "9800000001");
  const sunil = await family(ravi, "9800000002");
  const child = (await meena("/parent/me")).body.children[0];
  assert.equal(child.photo_id, added.body.photo_id);
  assert.match(child.enrolment_no, /^\d{7}$/);
  assert.equal((await meena(`/parent/files/${added.body.photo_id}`)).status, 200);
  assert.equal((await sunil(`/parent/files/${added.body.photo_id}`)).status, 404);

  // A new photo takes the old one's place, and it can be taken away.
  const next = (await office(`/students/${asha}/photo`, { file: photo })).body.photo_id;
  assert.notEqual(next, added.body.photo_id);
  assert.equal((await s.owner(`/files/${added.body.photo_id}`)).status, 404);
  assert.deepEqual((await s.owner(`/students/${asha}`)).body.documents, [], "a photo is not one of the documents");
  assert.equal((await office(`/students/${asha}/photo`, {})).body.photo_id, null);
  assert.equal((await s.owner(`/files/${next}`)).status, 404);
});

test("the owner sees how a student is doing in every exam, with the same figures as the report card", async (t) => {
  const s = await start(t);
  const ids = {};
  for (const [i, n] of ["Asha", "Ravi", "Neha"].entries()) ids[n] = (await s.owner("/students", kid(n, "5", i + 1))).body.id;
  const exam = async (name, date, marks, publish) => {
    await s.owner("/exams", { name, cls: "5", section: "A", date, subjects: "Maths:50, English:50" });
    const id = (await s.owner("/exams")).body.find((e) => e.name === name).id;
    await s.owner(`/exams/${id}/marks`, { marks: marks.map(([n, subject, score]) => ({ student_id: ids[n], subject, score })) }, "PUT");
    if (publish) assert.equal((await s.owner(`/exams/${id}/publish`, {})).status, 200);
    return id;
  };
  const one = await exam("Unit test", "2026-07-10", [["Asha", "Maths", "40"], ["Asha", "English", "30"], ["Ravi", "Maths", "50"], ["Ravi", "English", "45"], ["Neha", "Maths", "25"], ["Neha", "English", "AB"]], true);
  await exam("Half yearly", "2026-10-10", [["Asha", "Maths", "45"], ["Ravi", "Maths", "20"], ["Ravi", "English", "20"]], false);

  const a = (await s.owner(`/students/${ids.Asha}/performance`)).body;
  assert.deepEqual(a.exams.map((e) => [e.name, e.published, e.percent, e.place, e.of, e.classAverage]), [["Unit test", true, 70, 2, 3, 63.3], ["Half yearly", false, 90, 1, 2, 65]]);
  assert.deepEqual(a.exams[1].subjects.map((x) => [x.subject, x.entered, x.score]), [["English", false, null], ["Maths", true, 45]], "a mark not entered yet is left out, not counted as zero");
  assert.deepEqual(a.subjects.map((x) => [x.subject, x.exams, x.percent]), [["Maths", 2, 85], ["English", 1, 60]]);
  assert.equal(a.average, 80);

  // Neha missed English: zero for that paper, on the report card, in the analysis and here alike.
  const n = (await s.owner(`/students/${ids.Neha}/performance`)).body.exams[0];
  const card = (await s.owner(`/exams/${one}/report-cards`)).body.cards.find((c) => c.id === ids.Neha);
  const analysis = (await s.owner(`/exams/${one}/analysis`)).body;
  assert.deepEqual([n.percent, card.percent, analysis.lowest, n.grade], [25, 25, 25, card.grade]);
  assert.deepEqual(n.subjects.map((x) => [x.subject, x.absent, x.percent]), [["English", true, 0], ["Maths", false, 50]]);
  assert.match(card.enrolment_no, /^\d{7}$/);

  assert.deepEqual((await s.owner(`/students/${(await s.owner("/students", kid("New", "5", 9))).body.id}/performance`)).body.exams, []);
  assert.equal((await s.owner("/students/9999/performance")).status, 404);
  const other = s.person();
  await other("/signup", { school: "Second School", name: "Other", email: "other@example.test", password: "test-password-1" });
  assert.equal((await other(`/students/${ids.Asha}/performance`)).status, 404);
});

test("classmates are kept apart wherever the numbers allow it", () => {
  const room = (id, rows, cols, per_desk = 1, missing = []) => ({ id, rows, cols, per_desk, missing: JSON.stringify(missing) });
  const group = (cls, n, from = 0) => Array.from({ length: n }, (_, i) => ({ id: from + i + 1, cls, enrolment_no: String(2600000 + from + i) }));
  const seated = (students, rooms) => arrange(students, rooms).map((p) => ({ ...p, cls: p.student.cls }));

  // Two classes of the same size fill a room of 30 like a chessboard.
  const even = seated([...group("5", 15), ...group("6", 15, 100)], [room(1, 5, 3, 2)]);
  assert.equal(even.length, 30);
  assert.deepEqual(clashes(even), { beside: 0, behind: 0 });
  // Three classes of different sizes.
  const three = seated([...group("5", 14), ...group("6", 12, 100), ...group("7", 10, 200)], [room(1, 6, 6)]);
  assert.deepEqual(clashes(three), { beside: 0, behind: 0 });
  // One class alone with room to spare: a seat is left empty between them.
  const alone = seated(group("5", 12), [room(1, 4, 6)]);
  assert.equal(alone.length, 12);
  assert.deepEqual(clashes(alone), { beside: 0, behind: 0 });
  // One class in a room that is just big enough: everybody still gets a seat, and the pairs are counted.
  const tight = seated(group("5", 12), [room(1, 3, 4)]);
  assert.equal(tight.length, 12);
  assert.ok(clashes(tight).beside > 0);
  // Too few seats is refused. Missing desks are not used. Nobody is seated twice, and no seat is used twice.
  assert.throws(() => arrange(group("5", 13), [room(1, 3, 4)]), /13 students and only 12 seats/);
  assert.equal(seatsIn(room(1, 2, 3, 2, ["1-2"])).length, 10);
  const gaps = seated([...group("5", 5), ...group("6", 5, 100)], [room(1, 2, 3, 2, ["1-2"])]);
  assert.ok(gaps.every((p) => !(p.row === 1 && (p.pos === 3 || p.pos === 4))));
  assert.equal(new Set(gaps.map((p) => `${p.row}-${p.pos}`)).size, 10);
  assert.equal(new Set(gaps.map((p) => p.student.id)).size, 10);
});

test("a seating plan is made for an exam, changed by hand, and printed on the hall ticket", async (t) => {
  const s = await start(t);
  const ids = [];
  for (let i = 1; i <= 6; i++) ids.push((await s.owner("/students", kid(`Five ${i}`, "5", i))).body.id);
  for (let i = 1; i <= 5; i++) ids.push((await s.owner("/students", kid(`Six ${i}`, "6", 20 + i))).body.id);
  await s.owner("/exams", { name: "Half yearly", date: "2099-10-01", subjects: "Maths:100", classes: [{ cls: "5", section: "A" }, { cls: "6", section: "A" }] });
  const before = (await s.owner("/seating")).body;
  assert.deepEqual(before.exams.map((e) => [e.name, e.cls, e.students]), [["Half yearly", "5", 6], ["Half yearly", "6", 5]]);
  const rao = await s.login("teacher", "Rao", "5-A");
  assert.equal((await rao("/seating/rooms", { name: "Hall", rows: 3, cols: 4 })).status, 403);
  assert.equal((await s.owner("/seating/rooms", { name: "Hall", rows: 0, cols: 4 })).status, 400);
  const hall = (await s.owner("/seating/rooms", { name: "Room 101", rows: 3, cols: 2, per_desk: 2, door: "left", missing: ["3-2", "9-9"] })).body.id;
  assert.equal((await s.owner("/seating/rooms", { name: "room 101", rows: 3, cols: 2 })).status, 409);
  assert.deepEqual((await s.owner("/seating")).body.rooms.map((r) => [r.name, r.seats, r.door, r.missing]), [["Room 101", 10, "left", ["3-2"]]]);

  const exam_ids = before.exams.map((e) => e.id);
  const small = await s.owner("/seating/plans", { exam_ids, room_ids: [hall] });
  assert.equal(small.status, 400);
  assert.match(small.body.error, /11 students and only 10 seats/);
  const lab = (await s.owner("/seating/rooms", { name: "Lab", rows: 2, cols: 4 })).body.id;
  assert.equal((await rao("/seating/plans", { exam_ids, room_ids: [hall, lab] })).status, 403);
  const made = await s.owner("/seating/plans", { exam_ids, room_ids: [hall, lab] });
  assert.deepEqual([made.status, made.body.seated], [200, 11]);
  assert.equal((await s.owner("/seating/plans", { exam_ids, room_ids: [lab] })).status, 409, "one plan for an exam");
  assert.deepEqual((await s.owner("/seating")).body.exams, []);

  const plan = (await s.owner(`/seating/plans/${made.body.id}`)).body;
  assert.deepEqual(plan.rooms.map((r) => r.name), ["Room 101", "Lab"]);
  const taken = plan.rooms.flatMap((r) => r.taken.map((x) => ({ ...x, room_id: r.id })));
  assert.equal(taken.length, 11);
  assert.ok(taken.every((x) => /^\d{7}$/.test(x.enrolment_no) && /^[A-O]\d+$/.test(x.seat)));
  assert.deepEqual(plan.clashes, { beside: 0, behind: 0 });
  assert.equal(plan.unseated, 0);

  // A teacher sees every number and class, and the names of their own class only.
  const forRao = (await rao(`/seating/plans/${made.body.id}`)).body.rooms.flatMap((r) => r.taken);
  assert.ok(forRao.filter((x) => x.cls === "5").every((x) => x.name) && forRao.filter((x) => x.cls === "6").every((x) => x.name === "" && x.enrolment_no));

  // Two students change places; one moves to an empty seat; a seat that is not there is refused.
  const [a, b] = taken;
  const at = ({ room_id, row, pos }) => ({ room_id, row, pos });
  assert.equal((await s.owner(`/seating/plans/${made.body.id}/move`, { from: at(a), to: at(b) })).status, 200);
  const find = async (id) => (await s.owner(`/seating/plans/${made.body.id}`)).body.rooms.flatMap((r) => r.taken.map((x) => ({ ...x, room_id: r.id }))).find((x) => x.student_id === id);
  assert.deepEqual(at(await find(a.student_id)), at(b));
  assert.deepEqual(at(await find(b.student_id)), at(a));
  const free = { room_id: lab, row: 2, pos: 4 };
  assert.equal((await s.owner(`/seating/plans/${made.body.id}/move`, { from: at(b), to: free })).status, 200);
  assert.deepEqual(at(await find(a.student_id)), free);
  assert.equal((await s.owner(`/seating/plans/${made.body.id}/move`, { from: free, to: { room_id: hall, row: 3, pos: 3 } })).status, 404, "that desk is missing");
  assert.equal((await s.owner(`/seating/plans/${made.body.id}/move`, { from: { room_id: lab, row: 2, pos: 3 }, to: free })).status, 400, "nobody is there to move");

  // Changing the room later does not move anyone. A child who joins is counted as not seated until it is arranged again.
  await s.owner(`/seating/rooms/${hall}`, { name: "Room 101", rows: 1, cols: 1 }, "PUT");
  assert.equal((await s.owner(`/seating/plans/${made.body.id}`)).body.rooms[0].rows, 3);
  await s.owner("/students", kid("Late", "6", 50));
  assert.equal((await s.owner(`/seating/plans/${made.body.id}`)).body.unseated, 1);
  assert.equal((await s.owner(`/seating/plans/${made.body.id}/arrange`, {})).body.seated, 12);

  // The hall ticket and the parent app show the room and the seat.
  const five = plan.exams.find((e) => e.cls === "5").id;
  await s.owner(`/exams/${five}/schedule`, { papers: [{ subject: "Maths", date: "2099-10-01", start: "09:00", end: "11:00" }] }, "PUT");
  const tickets = (await s.owner(`/exams/${five}/hall-tickets`)).body.students;
  assert.ok(tickets.every((x) => x.seat.room && x.seat.seat && x.enrolment_no));
  const g = (await s.owner(`/students/${ids[0]}`)).body.guardians[0];
  await s.owner(`/students/${ids[0]}/guardians/${g.id}/verify`, {});
  const parent = s.person();
  await parent("/parent/activate", { phone: "9800000001", code: (await s.owner(`/students/${ids[0]}/guardians/${g.id}/invite`, {})).body.code, password: "test-parent-1" });
  assert.deepEqual((await parent(`/parent/children/${ids[0]}`)).body.datesheet[0].seat, tickets.find((x) => x.id === ids[0]).seat);

  assert.equal((await rao(`/seating/plans/${made.body.id}/delete`, {})).status, 403);
  assert.equal((await s.owner(`/seating/plans/${made.body.id}/delete`, {})).status, 200);
  assert.equal((await s.owner("/seating")).body.exams.length, 2);
  assert.equal((await s.owner(`/exams/${five}/hall-tickets`)).body.students[0].seat, null);
});
