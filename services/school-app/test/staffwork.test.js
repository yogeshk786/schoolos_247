/* Staff attendance, staff leave and payroll. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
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
  await owner("/signup", { school: "Staff School", name: "Owner", email: "owner@example.test", password: "test-password-1" });
  const staff = async (role, name, classes) => {
    const email = `${name.toLowerCase()}@example.test`;
    await owner("/users", { name, email, password: "test-password-2", role, classes });
    const p = person();
    await p("/login", { email, password: "test-password-2" });
    return Object.assign(p, { id: (await owner("/users")).body.find((u) => u.email === email).id });
  };
  return { db, owner, person, staff };
}
const shift = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);

test("staff attendance is marked by the owner or principal, and counted for the month", async (t) => {
  const s = await start(t);
  const anita = await s.staff("teacher", "Anita");
  const farah = await s.staff("staff", "Farah");
  const priya = await s.staff("principal", "Priya");
  const day = today();

  assert.equal((await farah("/staff/attendance")).status, 403, "the office does not see staff attendance");
  assert.equal((await anita("/staff/attendance")).status, 403);
  const blank = (await priya("/staff/attendance")).body;
  assert.equal(blank.date, day);
  assert.deepEqual(blank.staff.map((p) => [p.name, p.status]), [["Anita", null], ["Farah", null], ["Owner", null], ["Priya", null]]);

  assert.equal((await priya("/staff/attendance", { records: { [anita.id]: "present", [farah.id]: "absent", [priya.id]: "half" } })).status, 200);
  assert.equal((await priya("/staff/attendance", { date: shift(day, 1), records: { [anita.id]: "present" } })).status, 400, "not for tomorrow");
  assert.equal((await priya("/staff/attendance", { records: { [anita.id]: "holiday" } })).status, 400);
  assert.equal((await priya("/staff/attendance", { records: { 99999: "present" } })).status, 404);
  // Saving again changes the mark.
  assert.equal((await s.owner("/staff/attendance", { records: { [farah.id]: "present" } })).status, 200);
  assert.deepEqual((await s.owner("/staff/attendance")).body.staff.map((p) => p.status), ["present", "present", null, "half"]);

  const month = (await s.owner(`/staff/attendance/month?month=${day.slice(0, 7)}`)).body;
  assert.deepEqual(month.staff.map((p) => [p.name, p.present, p.half, p.marked, p.unpaid]), [["Anita", 1, 0, 1, 0], ["Farah", 1, 0, 1, 0], ["Owner", 0, 0, 0, 0], ["Priya", 0, 1, 1, 0.5]]);
  assert.equal((await s.owner("/staff/attendance/month?month=December")).status, 400);
});

test("staff ask for leave; an approved request goes into attendance", async (t) => {
  const s = await start(t);
  const anita = await s.staff("teacher", "Anita");
  const farah = await s.staff("staff", "Farah");
  const priya = await s.staff("principal", "Priya");
  const from = shift(today(), 3);
  const to = shift(today(), 4);

  const asked = await anita("/staff/leave", { from_date: from, to_date: to, reason: "Sister's wedding" });
  assert.equal(asked.status, 200);
  assert.equal((await anita("/staff/leave", { from_date: to, reason: "Again" })).status, 409, "the same days twice");
  assert.equal((await anita("/staff/leave", { from_date: to, to_date: from, reason: "Backwards" })).status, 400);
  assert.equal((await anita("/staff/leave", { user_id: farah.id, from_date: shift(today(), 9), reason: "For Farah" })).status, 403, "only your own");
  assert.equal((await priya("/staff/leave", { user_id: farah.id, from_date: shift(today(), 9), reason: "Phoned in" })).status, 200, "the principal can write one down for someone");

  // Each person sees their own; the owner and principal see everyone's.
  assert.deepEqual((await anita("/staff/leave")).body.map((l) => [l.name, l.status]), [["Anita", "pending"]]);
  assert.equal((await farah("/staff/leave")).body.length, 1);
  assert.equal((await s.owner("/staff/leave")).body.length, 2);

  assert.equal((await farah(`/staff/leave/${asked.body.id}/decide`, { status: "approved" })).status, 403);
  assert.equal((await anita(`/staff/leave/${asked.body.id}/decide`, { status: "approved" })).status, 403);
  assert.equal((await priya(`/staff/leave/${asked.body.id}/decide`, { status: "approved", note: "Enjoy" })).status, 200);
  assert.equal((await priya(`/staff/leave/${asked.body.id}/decide`, { status: "rejected" })).status, 409, "already answered");
  // Both days are now leave in attendance, for whichever month they fall in.
  const marked = await s.db.query("SELECT date, status FROM school_app.staff_attendance WHERE user_id=$1 ORDER BY date", [anita.id]);
  assert.deepEqual(marked.map((m) => [m.date, m.status]), [[from, "leave"], [to, "leave"]]);
  // A principal does not approve their own request; the owner does.
  const own = await priya("/staff/leave", { from_date: shift(today(), 20), reason: "Check-up" });
  assert.equal((await priya(`/staff/leave/${own.body.id}/decide`, { status: "approved" })).status, 403);
  assert.equal((await s.owner(`/staff/leave/${own.body.id}/decide`, { status: "rejected", note: "Exam week" })).status, 200);
  // A request still waiting can be taken back by the person who made it.
  const later = await anita("/staff/leave", { from_date: shift(today(), 30), reason: "Maybe" });
  assert.equal((await farah(`/staff/leave/${later.body.id}/cancel`, {})).status, 403);
  assert.equal((await anita(`/staff/leave/${later.body.id}/cancel`, {})).status, 200);
  assert.equal((await anita(`/staff/leave/${later.body.id}/cancel`, {})).status, 409);
});

test("the month's pay follows attendance, and only the owner sees it", async (t) => {
  const s = await start(t);
  const anita = await s.staff("teacher", "Anita");
  const farah = await s.staff("staff", "Farah");
  const priya = await s.staff("principal", "Priya");
  const month = today().slice(0, 7);
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();

  assert.equal((await priya("/payroll")).status, 403, "not even the principal");
  assert.equal((await priya(`/users/${anita.id}/salary`, { salary: 30000 }, "PUT")).status, 403);
  assert.equal((await s.owner(`/users/${anita.id}/salary`, { salary: 30000 }, "PUT")).status, 200);
  assert.equal((await s.owner(`/users/${farah.id}/salary`, { salary: 15000 }, "PUT")).status, 200);
  // Farah was absent today; Anita came for half the day.
  await s.owner("/staff/attendance", { records: { [anita.id]: "half", [farah.id]: "absent" } });

  const sheet = (await s.owner("/payroll")).body;
  assert.equal(sheet.month, month);
  const perDay = (salary) => Math.round(salary / days);
  assert.deepEqual(sheet.rows.map((r) => [r.name, r.salary, r.unpaid_days, r.deduction, r.net, r.saved]),
    [["Anita", 30000, 0.5, Math.round((30000 / days) * 0.5), 30000 - Math.round((30000 / days) * 0.5), false], ["Farah", 15000, 1, perDay(15000), 15000 - perDay(15000), false]]);
  assert.equal(sheet.unset, 2, "the owner and the principal have no salary set");

  // Saved as worked out, then with a bonus and a changed deduction.
  const kept = await s.owner("/payroll", { month, user_id: farah.id });
  assert.deepEqual([kept.status, kept.body.net], [200, 15000 - perDay(15000)]);
  const changed = await s.owner("/payroll", { month, user_id: farah.id, deduction: 0, bonus: 500, note: "Leave allowed. Festival bonus." });
  assert.equal(changed.body.net, 15500);
  assert.equal((await s.owner("/payroll", { month, user_id: priya.id })).status, 400, "no salary set");
  assert.equal((await s.owner("/payroll", { month, user_id: farah.id, deduction: 20000 })).status, 400, "more than the salary");

  // Paid once. After that it cannot be changed, and the person sees the slip.
  assert.equal((await s.owner(`/payroll/${changed.body.id}/pay`, { mode: "Cash" })).status, 200);
  assert.equal((await s.owner(`/payroll/${changed.body.id}/pay`, { mode: "Cash" })).status, 409);
  assert.equal((await s.owner("/payroll", { month, user_id: farah.id, bonus: 9000 })).status, 409);
  const after = (await s.owner(`/payroll?month=${month}`)).body;
  assert.deepEqual([after.total, after.paid], [15500 + 30000 - Math.round((30000 / days) * 0.5), 15500]);

  const mine = (await farah("/staff/me")).body;
  assert.deepEqual([mine.attendance.absent, mine.attendance.marked], [1, 1]);
  assert.deepEqual(mine.slips.map((x) => [x.month, x.net, x.mode, x.note]), [[month, 15500, "Cash", "Leave allowed. Festival bonus."]]);
  assert.deepEqual((await anita("/staff/me")).body.slips, [], "an unpaid month is not a slip yet");
  // Salaries are never in the staff list that others can read.
  assert.equal((await priya("/users")).status, 403);
});
