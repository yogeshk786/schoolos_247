import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { openDb } from "../server/local-db.js";
import { openEmbedded } from "../server/db.js";
import { openEmbedded as openOld } from "../fixtures/schema-v1.js";
import { createApp } from "../server/app.js";

let db, server, base, owner, other;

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
const staff = async (role, extra = {}) => {
  const email = `${role}@example.test`;
  assert.equal((await owner("POST", "/users", { name: role, email, role, password: "test-password-2", ...extra })).status, 200);
  const c = client();
  assert.equal((await c("POST", "/login", { email, password: "test-password-2" })).status, 200);
  return c;
};

before(async () => {
  db = await openDb();
  server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await signup("Gamma School", "g@example.test");
  other = await signup("Delta School", "d@example.test");
});
after(async () => {
  server.close();
  await db.close();
});

let five, six;
test("import previews first, reports row errors and shares a guardian between siblings", async () => {
  const rows = [
    { name: "Aarav", cls: "5", section: "a", parent: "Neha", phone: "9800000011", admission_no: "A1" },
    { name: "Anaya", cls: "6", parent: "Neha", phone: "9800000011", admission_no: "A2" },
    { name: "", cls: "5", parent: "X" },
    { name: "Aarav", cls: "5", parent: "Neha", phone: "9800000011", admission_no: "A1" },
  ];
  const preview = (await owner("POST", "/students/import", { rows, dryRun: true })).body;
  assert.deepEqual([preview.add, preview.update, preview.errors.map((e) => e.row)], [2, 0, [3, 4]]);
  assert.equal((await owner("GET", "/students")).body.length, 0, "a preview must not write");
  assert.equal((await owner("POST", "/students/import", { rows })).status, 400);
  assert.deepEqual((await owner("POST", "/students/import", { rows: rows.slice(0, 2) })).body, { added: 2, updated: 0 });
  const list = (await owner("GET", "/students")).body;
  [five, six] = ["Aarav", "Anaya"].map((n) => list.find((s) => s.name === n));
  assert.equal(five.section, "A");
  const g5 = (await owner("GET", `/students/${five.id}`)).body.guardians;
  const g6 = (await owner("GET", `/students/${six.id}`)).body.guardians;
  assert.equal(g5[0].id, g6[0].id);
  assert.equal(g5[0].verified_at, null);
});

test("duplicates are refused; a changed parent phone needs checking again", async () => {
  assert.equal((await owner("POST", "/students", { name: "Copy", cls: "1", parent: "P", admission_no: "a1" })).status, 409);
  const [g] = (await owner("GET", `/students/${five.id}`)).body.guardians;
  assert.equal((await owner("POST", `/students/${five.id}/guardians/${g.id}/verify`)).status, 200);
  assert.ok((await owner("GET", `/students/${five.id}`)).body.guardians[0].verified_at);
  assert.equal((await other("POST", `/students/${five.id}/guardians/${g.id}/verify`)).status, 404);
  assert.equal((await owner("PUT", `/students/${five.id}`, { phone: "9800000099" })).status, 200);
  const after_ = (await owner("GET", `/students/${five.id}`)).body;
  assert.equal(after_.student.admission_no, "A1", "fields left out are kept");
  assert.equal(after_.guardians[0].verified_at, null);
});

test("a teacher sees and marks only assigned classes, without fees or phone numbers", async () => {
  const teacher = await staff("teacher", { classes: "5-A" });
  const seen = (await teacher("GET", "/students")).body;
  assert.deepEqual(seen.map((s) => s.name), ["Aarav"]);
  assert.equal(seen[0].phone, undefined);
  assert.equal(seen[0].balance, undefined);
  assert.equal((await teacher("POST", "/attendance", { records: { [five.id]: false } })).status, 200);
  assert.equal((await teacher("POST", "/attendance", { records: { [six.id]: false } })).status, 404);
  await owner("POST", "/attendance", { records: { [six.id]: true } });
  assert.deepEqual((await teacher("GET", "/attendance")).body.map((a) => a.student_id), [five.id]);
  for (const [method, path] of [["GET", `/students/${five.id}`], ["GET", "/dashboard"], ["GET", "/leads"], ["GET", "/plans"], ["GET", "/users"], ["GET", "/audit"],
    ["GET", "/structure"], ["POST", "/students"], ["PUT", `/students/${five.id}`], ["POST", `/students/${five.id}/payments`], ["POST", "/messages/approve"]]) {
    assert.equal((await teacher(method, path)).status, 403, `${method} ${path}`);
  }
  assert.equal((await teacher("GET", "/DASHBOARD/")).status, 403);
});

test("principal and office staff get their own limits", async () => {
  const principal = await staff("principal");
  assert.equal((await principal("POST", "/classes", { cls: "7", sections: "A, B" })).status, 200);
  assert.equal((await principal("GET", "/audit")).status, 200);
  assert.equal((await principal("POST", "/plans", { cls: "5", name: "T", frequency: "annual", amount: 1 })).status, 403);
  assert.equal((await principal("POST", "/users", { name: "n", email: "n@example.test", password: "test-password-3" })).status, 403);
  const office = await staff("staff");
  for (const path of ["/classes", "/subjects", "/students/import", "/messages/approve"]) assert.equal((await office("POST", path)).status, 403, path);
  assert.equal((await office("GET", "/audit")).status, 403);
  assert.equal((await owner("POST", "/users", { name: "o", email: "o2@example.test", role: "owner", password: "test-password-3" })).status, 400);
  const structure = (await owner("GET", "/structure")).body;
  assert.equal(structure.classes.filter((c) => c.cls === "7").length, 2);
});

test("changes are recorded, and only for that school", async () => {
  const log = (await owner("GET", "/audit")).body;
  const actions = new Set(log.map((e) => e.action));
  for (const a of ["student.created", "students.imported", "student.updated", "guardian.verified", "attendance.saved", "user.added", "class.added"]) assert.ok(actions.has(a), a);
  assert.match(log.find((e) => e.action === "student.updated").detail, /919800000099/);
  assert.equal((await other("GET", "/audit")).body.length, 0);
});

test("a database from the first release upgrades without losing anything", async () => {
  const lite = new PGlite();
  const old = await openOld(lite);
  await old.query("INSERT INTO schools (name, slug) VALUES ('Old','old')");
  await old.query("INSERT INTO users (school_id, name, email, role, password_hash) VALUES (1,'O','o@example.test','owner','x:y')");
  for (const [name, active, tok] of [["Kid", true, "t1"], ["Sib", false, "t2"]]) {
    await old.query("INSERT INTO students (school_id, name, cls, parent, phone, share_token, active) VALUES (1,$1,'2','Mum','919800000055',$2,$3)", [name, tok, active]);
  }
  await openEmbedded(lite);
  const upgraded = await openEmbedded(lite); // a second start must change nothing
  const students = await upgraded.query("SELECT name, status, section FROM students ORDER BY id");
  assert.deepEqual(students, [{ name: "Kid", status: "active", section: "" }, { name: "Sib", status: "withdrawn", section: "" }]);
  assert.equal((await upgraded.query("SELECT id FROM guardians")).length, 1);
  assert.equal((await upgraded.query("SELECT student_id FROM student_guardians")).length, 2);
  await upgraded.query("INSERT INTO users (school_id, name, email, role, password_hash) VALUES (1,'T','t@example.test','teacher','x:y')");
  await lite.close();
});
