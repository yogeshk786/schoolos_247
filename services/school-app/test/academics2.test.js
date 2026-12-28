/* The timetable and the syllabus. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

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
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  };
  const owner = person();
  await owner("/signup", { school: "Timetable School", name: "Owner", email: "owner@example.test", password: "test-password-1" });
  const add = async (name, cls, section, phone) => (await owner("/students", { name, cls, section, parent: `${name}'s parent`, phone })).body.id;
  const staff = async (role, email, classes) => {
    await owner("/users", { name: email.split("@")[0], email, password: "test-password-2", role, classes });
    const p = person();
    await p("/login", { email, password: "test-password-2" });
    const id = (await owner("/users")).body.find((u) => u.email === email).id;
    return Object.assign(p, { id });
  };
  return { db, owner, person, add, staff };
}

test("a class gets a week of periods, and a teacher cannot be in two classes at once", async (t) => {
  const s = await start(t);
  await s.add("Asha", "5", "A", "9800000001");
  await s.add("Ravi", "6", "A", "9800000002");
  const anita = await s.staff("teacher", "anita@example.test", "5-A");
  const office = await s.staff("staff", "office@example.test");

  // Until the school sets its own, the standard day is shown: eight periods and a break.
  const empty = (await s.owner("/timetable?cls=5&section=A")).body;
  assert.equal(empty.standard, true);
  assert.equal(empty.periods.filter((p) => !p.is_break).length, 8);
  assert.deepEqual(empty.days.length, 6);
  assert.deepEqual(empty.cells, []);
  assert.deepEqual(empty.teachers.map((u) => u.name), ["anita"]);

  // Only the owner or principal writes it.
  assert.equal((await office("/timetable/cell", { cls: "5", section: "A", day: 1, period: 1, subject: "Maths", user_id: anita.id }, "PUT")).status, 403);
  assert.equal((await anita("/timetable/cell", { cls: "5", section: "A", day: 1, period: 1, subject: "Maths" }, "PUT")).status, 403);
  assert.equal((await s.owner("/timetable/cell", { cls: "5", section: "A", day: 1, period: 1, subject: "Maths", user_id: anita.id }, "PUT")).status, 200);
  assert.equal((await s.owner("/timetable/cell", { cls: "5", section: "A", day: 1, period: 2, subject: "English" }, "PUT")).status, 200);
  // The fifth row of the standard day is the break.
  assert.equal((await s.owner("/timetable/cell", { cls: "5", section: "A", day: 1, period: 5, subject: "Maths" }, "PUT")).status, 400);
  assert.equal((await s.owner("/timetable/cell", { cls: "5", section: "A", day: 7, period: 1, subject: "Maths" }, "PUT")).status, 400);

  // The same teacher, the same day and period, another class: refused, and it says where she is.
  const clash = await s.owner("/timetable/cell", { cls: "6", section: "A", day: 1, period: 1, subject: "Maths", user_id: anita.id }, "PUT");
  assert.equal(clash.status, 409);
  assert.match(clash.body.error, /anita is already teaching Class 5-A on Monday/);
  // Changing her own box is not a clash with herself.
  assert.equal((await s.owner("/timetable/cell", { cls: "5", section: "A", day: 1, period: 1, subject: "Mathematics", user_id: anita.id }, "PUT")).status, 200);

  const week = (await office("/timetable?cls=5&section=A")).body.cells;
  assert.deepEqual(week.map((c) => [c.day, c.period, c.subject, c.teacher]), [[1, 1, "Mathematics", "anita"], [1, 2, "English", null]]);
  // The teacher sees her own week.
  assert.deepEqual((await anita("/timetable/mine")).body.cells.map((c) => [c.cls, c.section, c.day, c.period, c.subject]), [["5", "A", 1, 1, "Mathematics"]]);

  // Monday is copied to the rest of the week; her box is skipped on no day, because she is free.
  const copied = (await s.owner("/timetable/copy-day", { cls: "5", section: "A", day: 1 })).body;
  assert.deepEqual([copied.copied, copied.skipped], [10, 0]);
  assert.equal((await s.owner("/timetable?cls=5&section=A")).body.cells.length, 12);
  // An empty subject clears a box.
  assert.equal((await s.owner("/timetable/cell", { cls: "5", section: "A", day: 2, period: 2, subject: "" }, "PUT")).body.cleared, true);
  assert.equal((await s.owner("/timetable?cls=5&section=A")).body.cells.length, 11);

  // The school sets a shorter day of its own: what was written in periods that no longer exist goes with them.
  assert.equal((await office("/timetable/periods", { periods: [{ label: "1", starts: "09:00", ends: "09:45" }] }, "PUT")).status, 403);
  assert.equal((await s.owner("/timetable/periods", { periods: [{ label: "1", starts: "09:00", ends: "08:00" }] }, "PUT")).status, 400);
  assert.equal((await s.owner("/timetable/periods", { periods: [{ label: "First", starts: "09:00", ends: "09:45" }, { label: "Lunch", starts: "09:45", ends: "10:15", is_break: true }, { label: "Second", starts: "10:15", ends: "11:00" }] }, "PUT")).status, 200);
  const after = (await s.owner("/timetable?cls=5&section=A")).body;
  assert.equal(after.standard, false);
  assert.deepEqual(after.periods.map((p) => [p.slot, p.label, p.is_break]), [[1, "First", false], [2, "Lunch", true], [3, "Second", false]]);
  assert.ok(after.cells.every((c) => c.period === 1), "only the first period is left");
});

test("topics are added in order, planned, and ticked off section by section", async (t) => {
  const s = await start(t);
  const asha = await s.add("Asha", "5", "A", "9800000001");
  await s.add("Neha", "5", "B", "9800000003");
  await s.add("Ravi", "6", "A", "9800000002");
  const anita = await s.staff("teacher", "anita@example.test", "5-A");
  const office = await s.staff("staff", "office@example.test");

  const added = await s.owner("/syllabus/topics", { cls: "5", subject: "Maths", titles: "Fractions\n\nDecimals\n  Area and perimeter  ", planned_for: "2020-01" });
  assert.deepEqual([added.status, added.body.added], [200, 3]);
  assert.equal((await office("/syllabus/topics", { cls: "5", subject: "Maths", titles: "Angles" })).status, 403, "the office does not write the syllabus");
  assert.equal((await anita("/syllabus/topics", { cls: "6", subject: "Maths", titles: "Algebra" })).status, 403, "nor a teacher for a class that is not hers");
  assert.equal((await anita("/syllabus/topics", { cls: "5", subject: "Maths", titles: "Angles" })).status, 200);
  assert.equal((await s.owner("/syllabus/topics", { cls: "5", subject: "Maths", titles: "X", planned_for: "January" })).status, 400);

  const page = (await anita("/syllabus?cls=5&subject=maths")).body;
  assert.deepEqual(page.topics.map((x) => [x.seq, x.title, x.planned_for]), [[1, "Fractions", "2020-01"], [2, "Decimals", "2020-01"], [3, "Area and perimeter", "2020-01"], [4, "Angles", ""]]);
  assert.deepEqual([page.sections, page.edit, page.tick], [["A", "B"], true, ["A"]]);
  assert.equal((await anita("/syllabus?cls=6&subject=Maths")).status, 403);

  // A lesson plan is written on the topic.
  const [fractions, decimals] = page.topics;
  assert.equal((await anita(`/syllabus/topics/${fractions.id}`, { title: "Fractions", plan: "Fold paper into halves and quarters. Exercise 7.1.", planned_for: "2020-01" }, "PUT")).status, 200);
  // She ticks her own section, not the other one.
  assert.equal((await anita(`/syllabus/topics/${fractions.id}/done`, { section: "A" })).status, 200);
  assert.equal((await anita(`/syllabus/topics/${fractions.id}/done`, { section: "A" })).status, 200, "ticking twice is harmless");
  assert.equal((await anita(`/syllabus/topics/${fractions.id}/done`, { section: "B" })).status, 403);
  assert.equal((await s.owner(`/syllabus/topics/${decimals.id}/done`, { section: "B" })).status, 200);
  const now = (await s.owner("/syllabus?cls=5&subject=Maths")).body;
  assert.deepEqual(now.topics.map((x) => Object.keys(x.done)), [["A"], ["B"], [], []]);
  assert.equal(now.topics[0].plan, "Fold paper into halves and quarters. Exercise 7.1.");
  assert.deepEqual(now.tick, ["A", "B"]);

  // The overview: 4 topics; A has 1 taught and 2 behind the plan (planned for a month long past), B the same.
  const overview = (await s.owner("/syllabus/overview")).body;
  assert.deepEqual(overview.map((r) => [r.cls, r.section, r.subject, r.total, r.done, r.late]), [["5", "A", "Maths", 4, 1, 2], ["5", "B", "Maths", 4, 1, 2]]);
  assert.deepEqual((await anita("/syllabus/overview")).body.map((r) => r.section), ["A"], "a teacher sees her own sections");

  // The tick comes off, and a topic can be removed.
  assert.equal((await s.owner(`/syllabus/topics/${decimals.id}/done`, { section: "B", done: false })).status, 200);
  assert.equal((await s.owner(`/syllabus/topics/${decimals.id}/delete`, {})).status, 200);
  assert.equal((await s.owner("/syllabus?cls=5&subject=Maths")).body.topics.length, 3);

  // The parent sees how far the child's section has got, and the week's timetable.
  await s.owner("/timetable/cell", { cls: "5", section: "A", day: 2, period: 3, subject: "Maths", user_id: anita.id }, "PUT");
  const g = (await s.owner(`/students/${asha}`)).body.guardians[0];
  await s.owner(`/students/${asha}/guardians/${g.id}/verify`, {});
  const code = (await s.owner(`/students/${asha}/guardians/${g.id}/invite`, {})).body.code;
  const parent = s.person();
  await parent("/parent/activate", { phone: "9800000001", code, password: "test-parent-1" });
  const child = (await parent(`/parent/children/${asha}`)).body;
  assert.deepEqual(child.syllabus, [{ subject: "Maths", total: 3, done: 1, last: "Fractions", next: "Area and perimeter" }]);
  assert.deepEqual(child.timetable.cells, [{ day: 2, period: 3, subject: "Maths", teacher: "anita" }]);
  assert.equal(child.timetable.periods.length, 9);
});
