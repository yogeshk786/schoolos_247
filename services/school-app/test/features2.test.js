import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { today } from "../server/util.js";

/* More of what the website promises: sibling discounts, transport routes, certificates, and warnings about unusual patterns. */
async function start(t) {
  const db = await openDb();
  const server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const client = () => {
    let cookie = "";
    return async (path, body, method = body ? "POST" : "GET") => {
      const res = await fetch(base + path, { method, headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  };
  const owner = client();
  await owner("/signup", { school: "Green Valley", name: "Owner", email: "owner@example.test", password: "test-password-1" });
  const add = async (name, cls, parent, phone, extra = {}) => (await owner("/students", { name, cls, section: "A", parent, phone, ...extra })).body.id;
  const staff = async (role, email, extra = {}) => {
    await owner("/users", { name: `${role} person`, email, role, password: "test-password-2", ...extra });
    const c = client();
    await c("/login", { email, password: "test-password-2" });
    return c;
  };
  return { db, owner, add, staff };
}
const school = { name: "Green Valley", lang: "en" };
const shift = (day, by) => new Date(Date.parse(day + "T00:00:00Z") + by * 864e5).toISOString().slice(0, 10);

test("brothers and sisters after the first get the sibling discount when a fee is billed", async (t) => {
  const s = await start(t);
  // Three children of one mother, and one unrelated child.
  const first = await s.add("Asha Rao", "5", "Meena Rao", "9800000001");
  const second = await s.add("Ravi Rao", "5", "Meena Rao", "9800000001");
  const third = await s.add("Neha Rao", "5", "Meena Rao", "9800000001", { discount_percent: 25 });
  const other = await s.add("Kabir Khan", "5", "Imran Khan", "9800000002");
  await s.owner("/plans", { cls: "5", name: "Tuition", frequency: "monthly", amount: 2000 });
  const plan = (await s.owner("/plans")).body[0].id;
  const net = async (id) => (await s.owner(`/students/${id}`)).body.lines.map((l) => l.net);

  // No sibling discount is set yet: only the child's own discount counts.
  await s.owner(`/plans/${plan}/generate`, { period: "Jan 2027", due_date: "2099-01-10" });
  assert.deepEqual([await net(first), await net(second), await net(third), await net(other)], [[2000], [2000], [1500], [2000]]);

  assert.equal((await s.owner("/school", { ...school, sibling_discount: 10 }, "PUT")).status, 200);
  assert.equal((await s.owner("/me")).body.school.sibling_discount, 10);
  await s.owner(`/plans/${plan}/generate`, { period: "Feb 2027", due_date: "2099-02-10" });
  // The first child pays in full; the second gets 10%; the third keeps their own larger 25%; the unrelated child pays in full.
  assert.deepEqual([(await net(first))[1], (await net(second))[1], (await net(third))[1], (await net(other))[1]], [2000, 1800, 1500, 2000]);
  const record = (await s.owner(`/students/${second}`)).body;
  assert.deepEqual([record.siblings.map((x) => x.name), record.siblingDiscount, (await s.owner(`/students/${first}`)).body.siblingDiscount, (await s.owner(`/students/${other}`)).body.siblings], [["Asha Rao", "Neha Rao"], true, false, []]);
  assert.equal((await s.owner("/school", { ...school, sibling_discount: 101 }, "PUT")).status, 400);
});

test("a transport route has a fee, students are put on it, and a period is billed once", async (t) => {
  const s = await start(t);
  const asha = await s.add("Asha", "5", "Meena", "9800000001");
  const ravi = await s.add("Ravi", "6", "Sunil", "9800000002");
  const office = await s.staff("staff", "office@example.test");
  assert.equal((await office("/routes", { name: "Route 1", fee: 800 })).status, 403, "only the owner sets fees");
  const made = await s.owner("/routes", { name: "Route 1: Station Road", stops: "Station, Market, Temple", fee: 800, vehicle: "RJ 22 PA 1234" });
  assert.equal(made.status, 200);
  assert.equal((await s.owner("/routes", { name: "route 1: station road", fee: 500 })).status, 409);
  const free = (await s.owner("/routes", { name: "Route 2", fee: 0 })).body.id;

  // The office can put a child on a route.
  assert.equal((await office(`/students/${asha}/route`, { route_id: made.body.id }, "PUT")).status, 200);
  assert.equal((await office(`/students/${ravi}/route`, { route_id: 999 }, "PUT")).status, 404);
  assert.deepEqual((await s.owner("/routes")).body.map((r) => [r.name, r.fee, r.students]), [["Route 1: Station Road", 800, 1], ["Route 2", 0, 0]]);
  // The routes list says who rides each route, so the office can see and change it from the route.
  assert.deepEqual((await s.owner("/routes")).body.map((r) => r.riders.map((x) => [x.name, x.cls])), [[["Asha", "5"]], []]);
  assert.equal((await s.owner(`/students/${asha}`)).body.route.name, "Route 1: Station Road");

  assert.deepEqual((await s.owner(`/routes/${made.body.id}/bill`, { period: "Jan 2027", due_date: "2099-01-10" })).body, { billed: 1 });
  assert.deepEqual((await s.owner(`/routes/${made.body.id}/bill`, { period: "jan 2027", due_date: "2099-01-10" })).body, { billed: 0 }, "the same period is never billed twice");
  assert.equal((await s.owner(`/routes/${free}/bill`, { period: "Jan 2027", due_date: "2099-01-10" })).status, 400, "a route with no fee");
  assert.deepEqual((await s.owner(`/students/${asha}`)).body.lines.map((l) => [l.title, l.net]), [["Transport · Route 1: Station Road · Jan 2027", 800]]);
  assert.deepEqual((await s.owner("/reports/fees")).body.heads.map((h) => [h.name, h.billed]), [["Transport", 800]]);

  // A child taken off the route is not billed the next time; a changed fee is used from then on.
  await office(`/students/${asha}/route`, { route_id: null }, "PUT");
  await office(`/students/${ravi}/route`, { route_id: made.body.id }, "PUT");
  await s.owner(`/routes/${made.body.id}`, { name: "Route 1: Station Road", stops: "Station", fee: 900, vehicle: "" }, "PUT");
  assert.deepEqual((await s.owner(`/routes/${made.body.id}/bill`, { period: "Feb 2027", due_date: "2099-02-10" })).body, { billed: 1 });
  assert.deepEqual([(await s.owner(`/students/${asha}`)).body.lines.length, (await s.owner(`/students/${ravi}`)).body.lines.map((l) => l.net)], [1, [900]]);
});

test("certificates are numbered by kind and keep the student's details as they were", async (t) => {
  const s = await start(t);
  const asha = await s.add("Asha Rao", "5", "Meena Rao", "9800000001", { dob: "2016-05-04", admission_no: "GV-7" });
  const ravi = await s.add("Ravi", "6", "Sunil", "9800000002");
  await s.owner("/school", { ...school, academic_year: "2026-27" }, "PUT");
  await s.owner(`/students/${asha}/charges`, { title: "Tuition", amount: 1500, due_date: "2020-01-01" });
  const office = await s.staff("staff", "office@example.test");
  assert.equal((await office(`/students/${asha}/certificates`, { kind: "bonafide" })).status, 403, "the owner or principal issues them");
  assert.equal((await s.owner(`/students/${asha}/certificates`, { kind: "diploma" })).status, 400);
  assert.equal((await s.owner("/students/999/certificates", { kind: "bonafide" })).status, 404);

  const one = (await s.owner(`/students/${asha}/certificates`, { kind: "bonafide", purpose: "Bank account" })).body;
  assert.deepEqual([one.kind, one.serial, one.issued_on, one.details.name, one.details.cls, one.details.parent, one.details.dob, one.details.admission_no, one.details.admitted_on, one.details.academic_year, one.details.purpose],
    ["bonafide", 1, today(), "Asha Rao", "5", "Meena Rao", "2016-05-04", "GV-7", today(), "2026-27", "Bank account"]);
  assert.equal((await s.owner(`/students/${ravi}/certificates`, { kind: "bonafide" })).body.serial, 2);
  assert.equal((await s.owner(`/students/${ravi}/certificates`, { kind: "character", conduct: "Very good" })).body.serial, 1, "each kind has its own numbers");

  // A transfer certificate says what is still owed, and can mark the child as having left.
  assert.equal((await s.owner(`/students/${asha}/certificates`, { kind: "transfer", reason: "Family moving", left_on: "2999-01-01" })).status, 400);
  assert.equal((await s.owner(`/students/${asha}/certificates`, { kind: "transfer" })).status, 400, "a reason is needed");
  const tc = (await s.owner(`/students/${asha}/certificates`, { kind: "transfer", reason: "Family moving to Jaipur", mark_left: true })).body;
  assert.deepEqual([tc.serial, tc.details.reason, tc.details.left_on, tc.details.conduct, tc.details.pending], [1, "Family moving to Jaipur", today(), "Good", 1500]);
  const after = (await s.owner("/students")).body.find((x) => x.id === asha);
  assert.deepEqual([after.status, after.active], ["transferred", false]);
  // Changing the record later does not change a certificate already issued; the office can see and reprint them.
  await s.owner(`/students/${asha}`, { name: "Asha R." }, "PUT");
  const list = (await office(`/students/${asha}/certificates`)).body;
  assert.deepEqual(list.map((c) => [c.kind, c.serial, c.details.name, c.issued_by]), [["transfer", 1, "Asha Rao", "Owner"], ["bonafide", 1, "Asha Rao", "Owner"]]);
  assert.ok((await s.owner("/audit")).body.some((a) => a.action === "certificate.issued" && /"kind":"transfer"/.test(a.detail)));
});

test("the owner is warned about a child absent for days, a class far below its usual, and a run of cancellations", async (t) => {
  const s = await start(t);
  const on = today();
  assert.deepEqual((await s.owner("/today")).body.unusual, []);
  const ids = [];
  for (const [i, name] of ["Asha", "Ravi", "Neha", "Kabir", "Diya"].entries()) ids.push(await s.add(name, "5", `${name} parent`, `980000000${i}`));
  const other = await s.add("Ira", "6", "Ira parent", "9800000009");
  const put = (id, day, status) => s.db.query("INSERT INTO attendance (school_id, student_id, date, present, status) VALUES (1,$1,$2,$3,$4)", [id, day, status !== "absent", status]);
  // Class 5: everyone present on four earlier days, except Asha who has been away the last three days including today.
  for (const back of [6, 5, 2, 1]) for (const id of ids) await put(id, shift(on, -back), id === ids[0] && back <= 2 ? "absent" : "present");
  // Today only two of five are in. Class 6 has one child, present as always.
  for (const [i, id] of ids.entries()) await put(id, on, i < 3 ? "absent" : "present");
  for (const back of [2, 1, 0]) await put(other, shift(on, -back), "present");

  const seen = (await s.owner("/today")).body.unusual;
  assert.deepEqual(seen.map((u) => [u.kind, u.page, u.text]), [
    ["absent_run", "Students", "Asha (Class 5-A) has been absent 3 school days in a row."],
    ["class_drop", "Attendance", "Class 5-A is at 40% today. It is usually 90%."],
  ]);
  // Office staff are not shown these; they are for the owner and principal.
  const office = await s.staff("staff", "office@example.test");
  assert.deepEqual((await office("/today")).body.unusual, []);

  // Three receipts cancelled and three waivers in a week are each called out.
  for (const id of ids.slice(0, 3)) {
    await s.owner(`/students/${id}/charges`, { title: "Tuition", amount: 1000, due_date: "2020-01-01" });
    const paid = (await s.owner(`/students/${id}/payments`, { amount: 400, mode: "Cash" })).body;
    const account = (await s.owner(`/students/${id}`)).body;
    await s.owner(`/payments/${account.payments[0].id}/cancel`, { reason: "Entered twice" });
    assert.ok(paid.receiptNo);
    await s.owner(`/dues/${account.lines[0].id}/waive`, { amount: 100, reason: "Hardship" });
  }
  const more = (await s.owner("/today")).body.unusual.map((u) => [u.kind, u.text]);
  assert.deepEqual(more.slice(-2), [["cancelled", "3 receipts were cancelled in the last 7 days."], ["waivers", "3 fee waivers in the last 7 days, ₹300 in all."]]);

  // Fees coming in at less than half of last month's pace are called out from the 10th of the month.
  const lastMonth = shift(`${on.slice(0, 8)}01`, -1).slice(0, 8) + "02";
  await s.db.query("INSERT INTO payments (school_id, student_id, receipt_no, amount, mode, date) VALUES (1,$1,9001,20000,'Cash',$2)", [ids[4], lastMonth]);
  const slow = (await s.owner("/today")).body.unusual.some((u) => u.kind === "collection_slow");
  assert.equal(slow, Number(on.slice(8)) >= 10);
});
