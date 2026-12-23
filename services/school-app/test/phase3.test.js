import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { openDb } from "../server/local-db.js";
import { openEmbedded } from "../server/db.js";
import { openEmbedded as openPrevious } from "../fixtures/schema-v3.js";
import { createApp } from "../server/app.js";
import { today } from "../server/util.js";

let db, server, base, owner, other, teacher, office, mum;

function client() {
  let cookie = "";
  return async (method, path, body) => {
    const res = await fetch(base + "/api" + path, {
      method, headers: { cookie, ...(method === "GET" ? {} : { "Content-Type": "application/json" }) },
      body: method === "GET" ? undefined : JSON.stringify(body || {}),
    });
    cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}
const signup = async (school, email) => {
  const c = client();
  assert.equal((await c("POST", "/signup", { school, name: "Owner", email, password: "test-password-1" })).status, 200);
  return c;
};
const login = async (role, extra = {}) => {
  const email = `p3-${role}@example.test`;
  await owner("POST", "/users", { name: role, email, role, password: "test-password-2", ...extra });
  const c = client();
  await c("POST", "/login", { email, password: "test-password-2" });
  return c;
};
const student = async (name, cls, tel) => (await owner("POST", "/students", { name, cls, section: "A", parent: `${name} parent`, phone: tel })).body.id;
const guardianOf = async (id) => (await owner("GET", `/students/${id}`)).body.guardians[0];

let kid, stranger, exam;
before(async () => {
  db = await openDb();
  server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await signup("Eta School", "h@example.test");
  other = await signup("Theta School", "t@example.test");
  kid = await student("Kid", "3", "9800000031");
  stranger = await student("Stranger", "4", "9800000032");
  teacher = await login("teacher", { classes: "3-A" });
  office = await login("staff");
});
after(async () => {
  server.close();
  await db.close();
});

test("a code is given only for a checked guardian, works once and expires after wrong tries", async () => {
  const g = await guardianOf(kid);
  const path = `/students/${kid}/guardians/${g.id}`;
  assert.equal((await office("POST", `${path}/invite`)).status, 400, "not checked yet");
  await office("POST", `${path}/verify`);
  assert.equal((await teacher("POST", `${path}/invite`)).status, 403);
  assert.equal((await other("POST", `${path}/invite`)).status, 404);
  const first = (await office("POST", `${path}/invite`)).body.code;
  for (let i = 0; i < 5; i++) assert.equal((await client()("POST", "/parent/activate", { phone: "9800000031", code: "WRONG111", password: "parent-pass-1" })).status, 403);
  assert.equal((await client()("POST", "/parent/activate", { phone: "9800000031", code: first, password: "parent-pass-1" })).status, 403, "burned by wrong tries");
  const code = (await office("POST", `${path}/invite`)).body.code;
  mum = client();
  assert.equal((await mum("POST", "/parent/activate", { phone: "9800000031", code: code.toLowerCase(), password: "parent-pass-1" })).status, 200);
  assert.equal((await client()("POST", "/parent/activate", { phone: "9800000031", code, password: "parent-pass-2" })).status, 403);
  assert.equal((await client()("POST", "/parent/login", { phone: "9800000031", password: "parent-pass-1" })).status, 200);
  assert.equal((await client()("POST", "/parent/login", { phone: "9800000031", password: "nope-nope" })).status, 401);
});

test("a parent sees only checked children, and a parent login opens nothing for staff", async () => {
  assert.deepEqual((await mum("GET", "/parent/me")).body.children.map((c) => c.name), ["Kid"]);
  assert.equal((await mum("GET", `/parent/children/${stranger}`)).status, 404);
  assert.equal((await mum("POST", `/parent/children/${stranger}/leave`, { from_date: today(), reason: "x" })).status, 404);
  assert.equal((await mum("GET", "/students")).status, 401);
  assert.equal((await owner("GET", "/parent/me")).status, 401);
  // Adding the same phone to another child shows nothing until the link is checked.
  await owner("POST", `/students/${stranger}/guardians`, { name: "Kid parent", phone: "9800000031" });
  assert.equal((await mum("GET", `/parent/children/${stranger}`)).status, 404);
});

test("homework reaches the class, and teachers cannot write for other classes", async () => {
  const work = { subject: "Maths", title: "Page 4", due_date: today() };
  assert.equal((await teacher("POST", "/homework", { ...work, cls: "4", section: "A" })).status, 403);
  assert.equal((await office("POST", "/homework", { ...work, cls: "3" })).status, 403);
  assert.equal((await teacher("POST", "/homework", { ...work, cls: "3", section: "A" })).status, 200);
  await owner("POST", "/homework", { ...work, title: "Other class", cls: "4" });
  assert.deepEqual((await mum("GET", `/parent/children/${kid}`)).body.homework.map((h) => h.title), ["Page 4"]);
  assert.deepEqual((await teacher("GET", "/homework")).body.map((h) => h.title), ["Page 4"]);
});

test("marks stay private until published; later changes need a reason", async () => {
  const details = { name: "Half yearly", cls: "3", section: "A", date: today(), subjects: "Maths:50, English:50" };
  assert.equal((await teacher("POST", "/exams", details)).status, 403);
  assert.equal((await owner("POST", "/exams", details)).status, 200);
  await owner("POST", "/exams", { ...details, cls: "4" });
  const mine = (await teacher("GET", "/exams")).body;
  assert.equal(mine.length, 1);
  exam = mine[0].id;
  const fourth = (await owner("GET", "/exams")).body.find((e) => e.cls === "4").id;
  assert.equal((await teacher("GET", `/exams/${fourth}`)).status, 404);
  assert.equal((await other("GET", `/exams/${exam}`)).status, 404);
  const mark = (subject, score, studentId = kid) => ({ student_id: studentId, subject, score });
  assert.equal((await teacher("PUT", `/exams/${exam}/marks`, { marks: [mark("Maths", 51)] })).status, 400);
  assert.equal((await teacher("PUT", `/exams/${exam}/marks`, { marks: [mark("Maths", 10, stranger)] })).status, 400);
  assert.equal((await teacher("PUT", `/exams/${exam}/marks`, { marks: [mark("Maths", 45)] })).status, 200);
  assert.deepEqual((await mum("GET", `/parent/children/${kid}`)).body.results, []);
  assert.equal((await teacher("POST", `/exams/${exam}/publish`)).status, 403);
  assert.equal((await owner("POST", `/exams/${exam}/publish`)).status, 400, "English is missing");
  await teacher("PUT", `/exams/${exam}/marks`, { marks: [mark("English", "ab")] });
  assert.equal((await owner("POST", `/exams/${exam}/publish`)).status, 200);
  const [result] = (await mum("GET", `/parent/children/${kid}`)).body.results;
  assert.deepEqual([result.total, result.max, result.percent, result.grade], [45, 100, 45, "C2"]);
  assert.equal((await teacher("PUT", `/exams/${exam}/marks`, { marks: [mark("Maths", 46)], reason: "x" })).status, 403);
  assert.equal((await owner("PUT", `/exams/${exam}/marks`, { marks: [mark("Maths", 46)] })).status, 409);
  assert.equal((await owner("PUT", `/exams/${exam}/marks`, { marks: [mark("Maths", 46)], reason: "Added up again" })).status, 200);
});

test("leave from a parent, alerts, fees and receipts", async () => {
  assert.equal((await mum("POST", `/parent/children/${kid}/leave`, { from_date: "2026-01-01", reason: "x" })).status, 400);
  assert.equal((await mum("POST", `/parent/children/${kid}/leave`, { from_date: today(), reason: "Wedding" })).status, 200);
  const [request] = (await office("GET", "/leave")).body;
  assert.equal(request.by_parent, true);
  await office("POST", `/leave/${request.id}/decide`, { status: "approved" });
  await teacher("POST", "/attendance", { records: { [kid]: "absent" } });
  await owner("POST", `/students/${kid}/charges`, { title: "Trip", amount: 200 });
  await office("POST", `/students/${kid}/payments`, { amount: 50, mode: "Cash" });
  await owner("POST", "/notices", { title: "Sports day", body: "Friday" });
  const me = (await mum("GET", "/parent/me")).body;
  assert.deepEqual(new Set(me.notifications.map((n) => n.kind)), new Set(["homework", "result", "leave", "absent", "receipt", "notice"]));
  const view = (await mum("GET", `/parent/children/${kid}`)).body;
  assert.deepEqual([view.fees.balance, view.fees.payments.length, view.leave[0].status], [150, 1, "approved"]);
  await mum("POST", "/parent/notifications/read");
  assert.ok((await mum("GET", "/parent/me")).body.notifications.every((n) => n.read_at));
  assert.ok((await owner("GET", "/audit")).body.some((e) => e.who === "A parent"));
});

test("changing the parent's phone, or stopping access, closes the child's records", async () => {
  await owner("PUT", `/students/${kid}`, { phone: "9800000099" });
  assert.deepEqual((await mum("GET", "/parent/me")).body.children, []);
  assert.equal((await mum("GET", "/parent/me")).body.notifications.length, 0);
  assert.equal((await mum("GET", `/parent/children/${kid}`)).status, 404);
});

test("the previous release upgrades without losing anything", async () => {
  const lite = new PGlite();
  const old = await openPrevious(lite);
  await old.query("INSERT INTO schools (name, slug) VALUES ('Old','old')");
  await openEmbedded(lite);
  const up = await openEmbedded(lite);
  assert.match((await up.query("SELECT grade_scale FROM schools"))[0].grade_scale, /^A1/);
  await up.query("INSERT INTO audit_events (school_id, guardian_id, action, entity) VALUES (1,1,'x','y')");
  await lite.close();
});
