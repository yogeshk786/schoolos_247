/* What a new student is charged, fees for one section, and finding the students who were missed. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { openDb } from "../server/local-db.js";
import { openEmbedded } from "../server/db.js";
import { createApp } from "../server/app.js";
import { addDays, feesFor, periodAt, planOverview } from "../server/charging.js";
import { today } from "../server/util.js";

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
  await owner("/signup", { school: "Charging School", name: "Owner", email: "owner@example.test", password: "test-password-1" });
  const login = async (role, name, classes) => {
    await owner("/users", { name, email: `${name.toLowerCase()}@example.test`, password: "test-password-2", role, classes });
    const p = person();
    await p("/login", { email: `${name.toLowerCase()}@example.test`, password: "test-password-2" });
    return p;
  };
  let n = 0;
  const add = async (name, cls, section = "A", more = {}, by = owner) => {
    const r = await by("/students", { name, cls, section, parent: `${name}'s parent`, phone: `98000${String(++n).padStart(5, "0")}`, ...more });
    assert.equal(r.status, 200, r.body?.error);
    return r.body;
  };
  const fee = async (name, cls, frequency, amount, section = "") => {
    assert.equal((await owner("/plans", { name, cls, section, frequency, amount })).status, 200);
    return (await owner("/plans")).body.find((p) => p.name === name && p.cls === cls && p.section === section);
  };
  const account = async (id) => (await owner(`/students/${id}`)).body;
  const planned = async (id) => (await owner("/plans")).body.find((p) => p.id === id);
  return { db, owner, login, add, fee, account, planned };
}

test("a period is named after its month, quarter or school year, which runs from April to March", () => {
  assert.equal(periodAt("monthly", "2026-12-28"), "Dec 2026");
  assert.deepEqual(["2026-04-01", "2026-09-30", "2026-12-28", "2027-03-31"].map((d) => periodAt("quarterly", d)), ["Q1 2026-27", "Q2 2026-27", "Q3 2026-27", "Q4 2026-27"]);
  assert.deepEqual(["2026-04-01", "2027-03-31", "2027-04-01"].map((d) => periodAt("annual", d)), ["2026-27", "2026-27", "2027-28"]);
});

test("a new student is charged their class's fees, so what is pending is right from the first day", async (t) => {
  const s = await start(t);
  const tuition = await s.fee("Tuition", "5", "annual", 24000);
  await s.fee("Computer", "5", "monthly", 300);
  await s.fee("Tuition", "6", "annual", 30000);

  // The form is told what to show before anything is saved.
  const shown = (await s.owner("/plans/for?cls=5&section=A")).body;
  assert.equal(shown.set, true);
  assert.deepEqual(shown.lines.map((l) => [l.name, l.amount, l.tick, l.period]), [["Computer", 300, true, periodAt("monthly", today())], ["Tuition", 24000, true, periodAt("annual", today())]]);
  assert.ok(shown.lines.every((l) => l.due > today()), "nobody is overdue on the day they join");
  assert.deepEqual((await s.owner("/plans/for?cls=9")).body, { set: false, lines: [] });

  const asha = await s.add("Asha", "5", "A", { fees: "usual" });
  assert.deepEqual([asha.fees.count, asha.fees.total], [2, 24300]);
  let a = await s.account(asha.id);
  assert.deepEqual([a.balance, a.overdue, a.charged], [24300, 0, true]);

  // The owner may leave a fee out and change an amount.
  const line = shown.lines.find((l) => l.name === "Tuition");
  const ravi = await s.add("Ravi", "5", "A", { fees: [{ ...line, amount: 6000 }] });
  a = await s.account(ravi.id);
  assert.deepEqual([a.balance, a.lines.length, a.lines[0].title], [6000, 1, `Tuition · ${line.period}`]);

  // A discount comes off, and a brother or sister gets the school's.
  const half = await s.add("Neha", "5", "A", { discount_percent: 50, fees: "usual" });
  assert.equal((await s.account(half.id)).balance, 12150);

  // Without anything said about fees, nothing is charged, and the list can tell that apart from being paid up.
  const plain = await s.add("Om", "5");
  assert.equal(plain.fees, null);
  const list = (await s.owner("/students")).body;
  assert.deepEqual(["Asha", "Om"].map((name) => { const x = list.find((y) => y.name === name); return [x.balance, x.charged]; }), [[24300, true], [0, false]]);

  // Billing the class afterwards for the same period reaches only the one who has not been charged.
  const bill = { period: line.period, due_date: addDays(today(), 10) };
  assert.equal((await s.owner(`/plans/${tuition.id}/generate`, bill)).body.billed, 1);
  assert.equal((await s.owner(`/plans/${tuition.id}/generate`, bill)).body.billed, 0);
  assert.equal((await s.account(ravi.id)).balance, 6000, "the lower amount stays");
  assert.equal((await s.account(plain.id)).balance, 24000);
});

test("office staff charge the usual fees, and only the owner can change them", async (t) => {
  const s = await start(t);
  const plan = await s.fee("Tuition", "5", "annual", 24000);
  const other = await s.fee("Tuition", "6", "annual", 30000);
  const office = await s.login("staff", "Ravi");
  const teacher = await s.login("teacher", "Rao", "5-A");
  assert.equal((await office("/plans/for?cls=5")).status, 200);
  assert.equal((await teacher("/plans/for?cls=5")).status, 403);
  assert.equal((await s.add("Asha", "5", "A", { fees: "usual" }, office)).fees.total, 24000);

  const body = { name: "Dev", cls: "5", section: "A", parent: "P", phone: "9800099999" };
  const line = { plan_id: plan.id, period: "2026-27", amount: 1, due: "2027-01-10" };
  assert.equal((await office("/students", { ...body, fees: [line] })).status, 403);
  assert.equal((await office("/students/1/fees", { fees: "usual" })).status, 403);
  // A refused fee leaves no student behind.
  for (const fees of [[{ ...line, plan_id: other.id }], [{ ...line, plan_id: 9999 }], [{ ...line, amount: 0 }], [{ ...line, amount: -5 }], [{ ...line, due: "soon" }], [{ ...line, period: "" }], [null], "everything", { a: 1 }]) {
    assert.equal((await s.owner("/students", { ...body, fees })).status, 400, JSON.stringify(fees));
  }
  assert.ok(!(await s.owner("/students")).body.some((x) => x.name === "Dev"));
  // The same line sent twice is charged once.
  const dev = (await s.owner("/students", { ...body, fees: [line, line] })).body;
  assert.equal((await s.account(dev.id)).balance, 1);
  // What was charged is in the activity log.
  assert.ok((await s.owner("/audit")).body.some((e) => e.action === "fee.charged"));
});

test("a child is charged when they are admitted from an enquiry, and an applicant only when taken in", async (t) => {
  const s = await start(t);
  await s.fee("Tuition", "5", "annual", 24000);
  await s.owner("/leads", { child: "Ira", cls: "5", parent: "P", phone: "9811100001", source: "Walk-in" });
  const lead = (await s.owner("/leads")).body.find((l) => l.child === "Ira");
  const done = await s.owner(`/leads/${lead.id}`, { status: "admitted", section: "A", fees: "usual" }, "PUT");
  assert.equal(done.body.fees.total, 24000);
  const ira = (await s.owner("/students")).body.find((x) => x.name === "Ira");
  assert.equal(ira.balance, 24000);

  const dev = await s.add("Dev", "5", "A", { status: "applicant", fees: "usual" });
  assert.equal(dev.fees, null, "an applicant owes nothing yet");
  assert.equal((await s.owner(`/students/${dev.id}`, { status: "active", fees: "usual" }, "PUT")).body.fees.total, 24000);
  assert.equal((await s.owner(`/students/${dev.id}`, { name: "Dev Rao" }, "PUT")).body.fees, null);
  assert.equal((await s.account(dev.id)).balance, 24000);
});

test("a fee can be for one section, and takes the place of the class's fee of the same name", async (t) => {
  const s = await start(t);
  const [a1, a2, b1] = [await s.add("Asha", "2", "A"), await s.add("Amit", "2", "A"), await s.add("Bina", "2", "B")];
  // Typed the way people say it, "2-A" is section A of class 2.
  await s.owner("/plans", { cls: "Class 2-a", name: "Lab", frequency: "annual", amount: 500 });
  const lab = (await s.owner("/plans")).body.find((p) => p.name === "Lab");
  assert.deepEqual([lab.cls, lab.section, lab.students], ["2", "A", 2]);

  const all = await s.fee("Tuition", "2", "annual", 20000);
  const onlyA = await s.fee("Tuition", "2", "annual", 25000, "A");
  assert.notEqual(all.id, onlyA.id);
  assert.deepEqual([(await s.planned(all.id)).students, (await s.planned(onlyA.id)).students], [1, 2]);
  const bill = { period: "2026-27", due_date: today() };
  assert.equal((await s.owner(`/plans/${all.id}/generate`, bill)).body.billed, 1);
  assert.equal((await s.owner(`/plans/${onlyA.id}/generate`, bill)).body.billed, 2);
  assert.deepEqual([(await s.account(a1.id)).balance, (await s.account(a2.id)).balance, (await s.account(b1.id)).balance], [25000, 25000, 20000]);
  // Saving the same fee again changes it instead of adding another.
  await s.owner("/plans", { cls: "2", section: "a", name: "Tuition", frequency: "annual", amount: 26000 });
  assert.equal((await s.owner("/plans")).body.filter((p) => p.name === "Tuition").length, 2);
  // A school that calls a class "2-A" keeps it.
  await s.add("Cyrus", "3-A", "");
  await s.owner("/plans", { cls: "3-A", name: "Tuition", frequency: "annual", amount: 100 });
  assert.ok((await s.owner("/plans")).body.some((p) => p.cls === "3-A" && p.section === "" && p.students === 1));
});

test("the students a bill missed are listed, and charged only when asked", async (t) => {
  const s = await start(t);
  const plan = await s.fee("Tuition", "5", "annual", 24001);
  const [first, second] = [await s.add("Asha", "5"), await s.add("Bala", "5", "B")];
  assert.equal((await s.planned(plan.id)).last, undefined, "nobody is missing from a bill that was never made");
  const period = periodAt("annual", today());
  assert.equal((await s.planned(plan.id)).next.period, period);
  await s.owner(`/plans/${plan.id}/generate`, { period, due_date: today(), instalments: 3 });
  const late = await s.add("Chetan", "5");
  const later = await s.add("Dina", "5", "A", { discount_percent: 10 });
  await s.add("Esha", "5", "A", { admitted_on: "2099-01-01" });
  const { last, next } = await s.planned(plan.id);
  assert.deepEqual([last.period, last.parts, last.charged, last.missing.map((x) => x.name)], [period, 3, 2, ["Chetan", "Dina"]]);
  assert.notEqual(next.period, period, "the next bill is for the next year");
  assert.equal((await s.account(late.id)).balance, 0, "looking charges nobody");

  const due = addDays(today(), 7);
  const office = await s.login("staff", "Ravi");
  const send = { period, due_date: due, student_ids: [late.id] };
  assert.equal((await office(`/plans/${plan.id}/missed`, send)).status, 403);
  assert.equal((await s.owner(`/plans/${plan.id}/missed`, { ...send, student_ids: [] })).status, 400);
  assert.equal((await s.owner(`/plans/${plan.id}/missed`, { ...send, period: "2001-02" })).status, 409);
  // Someone who already has it is never charged again, whoever is named.
  assert.equal((await s.owner(`/plans/${plan.id}/missed`, { ...send, student_ids: [late.id, first.id, 9999] })).body.billed, 1);
  const a = await s.account(late.id);
  assert.deepEqual([a.balance, a.overdue, a.lines.length], [24001, 0, 3]);
  assert.equal(a.lines.map((l) => l.due_date).sort()[0], due, "a part already due is asked for by the date given");
  assert.equal((await s.account(second.id)).lines.length, 3);
  assert.equal((await s.owner(`/plans/${plan.id}/missed`, { ...send, student_ids: [late.id, later.id] })).body.billed, 1);
  assert.equal((await s.account(later.id)).balance, 24001 - 2400);
  assert.deepEqual((await s.planned(plan.id)).last.missing, []);

  // The first child charged joined late and paid less, for the last two parts only. The rest of the class still owes the fee as it is set.
  const eight = await s.fee("Tuition", "8", "annual", 40000);
  const part = (n, due) => ({ plan_id: eight.id, period, part: n, parts: 4, amount: 3000, due });
  await s.add("Gita", "8", "A", { fees: [part(3, addDays(today(), 70)), part(4, addDays(today(), 100))] });
  const hari = await s.add("Hari", "8", "A", { fees: "usual" });
  assert.equal(hari.fees.total, 40000);
  const indu = await s.add("Indu", "8");
  await s.owner(`/plans/${eight.id}/missed`, { period, due_date: due, student_ids: [indu.id] });
  assert.deepEqual([(await s.account(indu.id)).balance, (await s.account(indu.id)).lines.length], [40000, 4]);

  // One student who is already here can be charged from their own page.
  const own = await s.add("Farid", "5");
  assert.equal((await s.owner(`/students/${own.id}/fees`, { fees: "usual" })).body.fees.total, 24001);
  assert.equal((await s.owner(`/students/${own.id}/fees`, { fees: "usual" })).body.fees.count, 0);
  assert.deepEqual((await s.owner(`/plans/for?cls=5&section=A&student=${own.id}`)).body.lines, []);
});

test("someone joining part way is offered what is left, on dates that do not depend on when this runs", async (t) => {
  const s = await start(t);
  const at = async (now, cls, more = {}) => (await feesFor(s.db.query, 1, { cls, now, ...more })).lines.map((l) => [l.period, l.part, l.due, l.tick]);
  const yearly = await s.fee("Tuition", "5", "annual", 40000);
  const monthly = await s.fee("Bus pass", "7", "monthly", 900);
  const quarter = await s.fee("Tuition", "8", "quarterly", 5000);
  for (const [name, cls] of [["Asha", "5"], ["Bala", "7"], ["Chetan", "8"]]) await s.add(name, cls, "A", { admitted_on: "2026-04-05" });

  // One bill for the year, sent before the year began: the whole of it, due in a week.
  await s.owner(`/plans/${yearly.id}/generate`, { period: "2026-27", due_date: "2026-03-20" });
  assert.deepEqual(await at("2026-12-28", "5"), [["2026-27", 1, "2027-01-04", true]]);
  // Next April nobody in the new class has been charged for the new year, so nothing is ticked and nobody is called missing.
  assert.deepEqual(await at("2027-04-02", "5"), [["2027-28", 1, "2027-04-09", false]]);
  await s.db.query("UPDATE students SET admitted_on='2026-05-01' WHERE name='Asha'");
  const [late] = [await s.add("Late", "5", "A", { admitted_on: "2026-06-01" })];
  const missing = async (now, id) => (await planOverview(s.db.query, 1, now)).find((p) => p.id === id).last.missing.map((x) => x.id);
  assert.deepEqual(await missing("2026-12-28", yearly.id), [late.id]);
  assert.deepEqual(await missing("2027-04-02", yearly.id), []);

  // Months: this month's, not the ones before they came.
  for (const [period, due_date] of [["Nov 2026", "2026-11-10"], ["Dec 2026", "2026-12-10"]]) await s.owner(`/plans/${monthly.id}/generate`, { period, due_date });
  assert.deepEqual(await at("2026-12-28", "7"), [["Dec 2026", 1, "2027-01-04", true]]);
  assert.deepEqual(await at("2026-12-28", "7", { joined: "2026-11-15" }), [["Nov 2026", 1, "2027-01-04", true], ["Dec 2026", 1, "2027-01-04", true]]);
  assert.deepEqual(await at("2027-01-05", "7"), [["Jan 2027", 1, "2027-01-12", false]], "January goes out to the whole class together");

  // A year split into parts: the ones still to come are ticked, the ones before they joined are shown but not.
  await s.owner(`/plans/${quarter.id}/generate`, { period: "2026-27", due_date: "2026-10-10", instalments: 4 });
  assert.deepEqual(await at("2026-12-28", "8"), [["2026-27", 1, "2027-01-04", false], ["2026-27", 2, "2027-01-04", false], ["2026-27", 3, "2027-01-04", true], ["2026-27", 4, "2027-01-10", true]]);

  // A child moved up from another class keeps the bills of that class. They are not this class's price, and they are not missing.
  const six = await s.fee("Tuition", "6", "annual", 55000);
  const moved = await s.add("Moved", "5", "A", { admitted_on: "2025-04-05" });
  await s.owner(`/plans/${yearly.id}/missed`, { period: "2026-27", due_date: "2026-12-30", student_ids: [moved.id] });
  await s.owner(`/students/${moved.id}`, { cls: "6" }, "PUT");
  const plan = (await planOverview(s.db.query, 1, "2026-12-28")).find((p) => p.id === six.id);
  assert.equal(plan.last, undefined);
  await s.add("New", "6", "A", { fees: [{ plan_id: six.id, period: "2026-27", amount: 55000, due: "2027-01-10" }] });
  const after = (await planOverview(s.db.query, 1, "2026-12-28")).find((p) => p.id === six.id).last;
  assert.deepEqual([after.charged, after.missing], [2, []]);
  assert.equal((await feesFor(s.db.query, 1, { cls: "6", now: "2026-12-28" })).lines[0].amount, 55000);
});

test("two people admitting at the same moment both succeed", async (t) => {
  const s = await start(t);
  await s.fee("Tuition", "5", "annual", 24000);
  const names = ["One", "Two", "Three", "Four"];
  for (const [i, child] of names.entries()) await s.owner("/leads", { child, cls: "5", parent: "P", phone: `981110001${i}`, source: "Walk-in" });
  const leads = (await s.owner("/leads")).body;
  const done = await Promise.all(leads.map((l) => s.owner(`/leads/${l.id}`, { status: "admitted", section: "A", fees: "usual" }, "PUT")));
  assert.deepEqual(done.map((r) => [r.status, r.body.fees?.total]), names.map(() => [200, 24000]));
  assert.equal(new Set((await s.owner("/students")).body.map((x) => x.enrolment_no)).size, 4);
});

test("a fee saved as 2-A before sections existed starts to reach section A, on an old database and a new one", async () => {
  const pg = new PGlite();
  const db = await openEmbedded(pg);
  await db.query("INSERT INTO schools (id, name, slug) VALUES (1, 'Old School', 'old')");
  for (const [name, cls, section] of [["Asha", "2", "A"], ["Bina", "2", "B"], ["Cyrus", "3-A", ""], ["Dina", "3", "A"]]) {
    await db.query("INSERT INTO students (school_id, name, cls, section, parent, phone, share_token) VALUES (1,$1,$2,$3,'P','',$1)", [name, cls, section]);
  }
  // Put the table back to how it was, with the old rule on it.
  await pg.exec(`SET search_path TO school_app; DROP INDEX fee_plans_one; ALTER TABLE fee_plans DROP COLUMN section; ALTER TABLE fee_plans ADD CONSTRAINT fee_plans_school_id_cls_name_key UNIQUE (school_id, cls, name);
    INSERT INTO fee_plans (school_id, cls, name, frequency, amount) VALUES (1,'2-A','Tuition','annual',25000), (1,'3-A','Tuition','annual',100), (1,'9-Z','Tuition','annual',5), (1,'2','Tuition','annual',20000);
    UPDATE setup_done SET stamp = 'older';`);
  const again = await openEmbedded(pg);
  const plans = await again.query("SELECT cls, section, amount FROM fee_plans ORDER BY id");
  assert.deepEqual(plans, [{ cls: "2", section: "A", amount: 25000 }, { cls: "3-A", section: "", amount: 100 }, { cls: "9-Z", section: "", amount: 5 }, { cls: "2", section: "", amount: 20000 }]);
  await again.close();
});
