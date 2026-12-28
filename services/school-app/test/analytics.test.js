/* Analytics: how an exam went, and the school's figures over time. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { today } from "../server/util.js";

test("an exam is analysed, and the school's figures are drawn from the records", async (t) => {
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
  await owner("/signup", { school: "Analytics School", name: "Owner", email: "owner@example.test", password: "test-password-1" });
  const login = async (role, name, classes) => {
    await owner("/users", { name, email: `${name.toLowerCase()}@example.test`, password: "test-password-2", role, classes });
    const p = person();
    await p("/login", { email: `${name.toLowerCase()}@example.test`, password: "test-password-2" });
    return p;
  };
  const add = async (name, cls, phone) => (await owner("/students", { name, cls, section: "A", parent: `${name}'s parent`, phone })).body.id;
  const asha = await add("Asha", "5", "9800000001");
  const ravi = await add("Ravi", "5", "9800000002");
  const neha = await add("Neha", "5", "9800000003");
  const kabir = await add("Kabir", "6", "9800000004");
  const day = today();

  const made = await owner("/exams", { name: "Half yearly", cls: "5", section: "A", date: day, subjects: "Maths:50, English:50" });
  assert.equal(made.status, 200);
  const listed = (await owner("/exams")).body;
  const exam = (Array.isArray(listed) ? listed : listed.exams).find((e) => e.name === "Half yearly").id;
  // Asha 45 + 40 = 85%. Ravi 20 + 10 = 30%, below the pass mark of 33. Neha missed English, which counts as zero, as on the report card: 25 of 100 = 25%.
  const marks = [[asha, "Maths", "45"], [asha, "English", "40"], [ravi, "Maths", "20"], [ravi, "English", "10"], [neha, "Maths", "25"], [neha, "English", "AB"]]
    .map(([student_id, subject, score]) => ({ student_id, subject, score }));
  assert.equal((await owner(`/exams/${exam}/marks`, { marks }, "PUT")).status, 200);

  const a = (await owner(`/exams/${exam}/analysis`)).body;
  assert.deepEqual([a.students, a.pass, a.average, a.highest, a.lowest, a.passed], [3, 33, 46.7, 85, 25, 33.3]);
  assert.deepEqual(a.top.map((s) => [s.name, s.percent]), [["Asha", 85], ["Ravi", 30], ["Neha", 25]]);
  assert.deepEqual(a.help.map((s) => s.name), ["Neha", "Ravi"]);
  assert.deepEqual(a.subjects.map((s) => [s.subject, s.sat, s.average, s.highest, s.lowest]), [["English", 2, 50, 40, 10], ["Maths", 3, 60, 45, 20]]);
  assert.deepEqual(a.bands.map((b) => b.students), [0, 1, 0, 0, 2]);

  // A teacher sees it for a class of theirs, and not for another.
  const rao = await login("teacher", "Rao", "5-A");
  const das = await login("teacher", "Das", "6-A");
  assert.equal((await rao(`/exams/${exam}/analysis`)).status, 200);
  assert.equal((await das(`/exams/${exam}/analysis`)).status, 403);
  assert.equal((await owner("/exams/99999/analysis")).status, 404);

  // The whole school: attendance, fees, admissions, each class and each exam.
  await owner("/attendance", { records: { [asha]: "present", [ravi]: "absent", [neha]: "present", [kabir]: "excused" } });
  await owner(`/students/${asha}/charges`, { title: "Tuition", amount: 5000, due_date: "2020-01-01" });
  await owner(`/students/${asha}/payments`, { amount: 2000, mode: "Cash" });
  await owner("/leads", { child: "Ira", cls: "3", parent: "Sunita", phone: "9800000009", source: "Walk-in" });
  await owner("/expenses", { category: "Electricity", amount: 500 });

  assert.equal((await rao("/analytics")).status, 403);
  const office = await login("staff", "Farah");
  assert.equal((await office("/analytics")).status, 403);
  const d = (await owner("/analytics")).body;
  assert.equal(d.month, day.slice(0, 7));
  // Kabir's excused day is left out: 2 present of 3 counted.
  assert.deepEqual(d.attendance.map((x) => [x.date, x.marked, x.present, x.percent]), [[day, 3, 2, 66.7]]);
  assert.deepEqual([d.totals.students, d.totals.attendance, d.totals.collected, d.totals.pending, d.totals.overdue], [4, 66.7, 2000, 3000, 3000]);
  assert.deepEqual(d.money.at(-1), { month: d.month, income: 2000, spent: 500, left: 1500 });
  assert.deepEqual(d.admissions.stages.find((s) => s.stage === "new"), { stage: "new", count: 1 });
  assert.deepEqual(d.admissions.months.at(-1), { month: d.month, asked: 1, admitted: 0 });
  assert.deepEqual(d.classes.map((c) => [c.cls, c.students, c.attendance, c.pending, c.exam?.average ?? null]), [["5-A", 3, 66.7, 3000, 46.7], ["6-A", 1, 0, 0, null]]);
  assert.deepEqual(d.exams.map((e) => [e.name, e.cls, e.students, e.average, e.passed]), [["Half yearly", "5-A", 3, 46.7, 33.3]]);

  // The principal sees everything except money.
  const principal = await login("principal", "Priya");
  const p = (await principal("/analytics")).body;
  assert.equal(p.money, null);
  assert.equal(p.exams.length, 1);
});
