/* Uploads from a school's ERP: reading files laid out in different ways, and keeping fees, attendance and marks in step with them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { today } from "../server/util.js";
import { amountOf, dateOf, monthIn, dayHeading, openSheet, classReader, ownClass, sameChild } from "../server/sheet.js";

const day = (n) => new Date(Date.parse(`${today()}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const indian = (iso) => iso.split("-").reverse().join("/");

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
  await owner("/signup", { school: "ERP School", name: "Owner", email: "owner@example.test", password: "test-password-1" });
  const add = async (name, cls, section, admission_no, more = {}) => (await owner("/students", { name, cls, section, admission_no, parent: `Parent of ${name}`, ...more })).body.id;
  const kids = {
    aarav: await add("Aarav Sharma", "5", "A", "0012", { phone: "9800000012" }),
    diya: await add("Diya Patel", "5", "A", "13", { phone: "9800000013" }),
    kabir: await add("Kabir Khan", "5", "B", "14", { phone: "9800000014" }),
    zoya: await add("Zoya Ali", "6", "A", "", { phone: "9800000015" }),
  };
  const send = (step, kind, table, options = {}, who = owner) => who(`/erp/${step}`, { kind, table, options, file: "erp.xlsx" });
  const balance = async (id) => (await owner(`/students/${id}`)).body.balance;
  const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  return { db, owner, person, kids, send, balance, ok, add };
}

test("amounts, dates and day headings are read the way schools in India write them", () => {
  for (const [v, n] of [["₹ 1,500.00", 1500], ["1500/-", 1500], ["Rs. 2,45,000", 245000], ["1,200 Dr", 1200], ["500 Cr", -500], ["(500)", -500], ["-500", -500], ["", 0], ["-", 0], ["Nil", 0], ["2450.50", 2451]]) assert.equal(amountOf(v), n, v);
  for (const v of ["paid", "12 months", "1500 + 200", "0x10"]) assert.ok(Number.isNaN(amountOf(v)), v);
  for (const [v, d] of [["05/12/2026", "2026-12-05"], ["5-Dec-26", "2026-12-05"], ["5 December 2026", "2026-12-05"], ["31.12.2026", "2026-12-31"], ["2026-12-31", "2026-12-31"], ["31/12/2026 10:30", "2026-12-31"], ["31/02/2026", ""], ["12/31/2026", ""], ["soon", ""]]) assert.equal(dateOf(v), d, v);
  for (const [v, m] of [["Attendance register for December 2026", "2026-12"], ["Month: Dec-26", "2026-12"], ["12/2026", "2026-12"], ["Green Valley School", ""]]) assert.equal(monthIn(v), m, v);
  for (const [v, d] of [["1", { day: 1 }], ["01 Mon", { day: 1 }], ["Day 7", { day: 7 }], ["01-Dec", { day: 1, month: 12 }], ["01/12/2026", { date: "2026-12-01" }], ["32", null], ["Total", null], ["P", null]]) assert.deepEqual(dayHeading(v), d, v);
});

test("classes and names written another way are still the same class and child", () => {
  const read = classReader(["5", "10", "Nursery"]);
  for (const v of ["5-A", "V A", "Class 5 - A", "5th A", "05/A", "5A", "Std. V-A"]) assert.deepEqual(read(v), { cls: "5", section: "A" }, v);
  assert.deepEqual(read("X", "b"), { cls: "10", section: "B" });
  assert.deepEqual(read("nursery"), { cls: "Nursery", section: "" });
  assert.equal(read("12").unknown, true);
  assert.deepEqual(classReader(["Grade 5"])("V-A"), { cls: "Grade 5", section: "A" });
  assert.ok(sameChild("Aarav Sharma", "SHARMA AARAV"));
  assert.ok(sameChild("Mohd. Irfan Khan", "Md Irfan Khan"));
  assert.ok(sameChild("Aarav Sharma", "Aarav Kumar Sharma"));
  assert.ok(!sameChild("Aarav Sharma", "Diya Sharma"));
});

test("a student list from the ERP goes into the school's own classes", async (t) => {
  const own = ownClass(["5", "6", "11", "KG", "Nursery"]);
  for (const [cls, section, want] of [["V", "", { cls: "5", section: "" }], ["5A", "", { cls: "5", section: "A" }], ["IX", "B", { cls: "9", section: "B" }], ["nursery", "", { cls: "Nursery", section: "" }],
    ["11 Science", "", null], ["KG 1", "", null], ["LKG", "", null], ["9", "", null]]) assert.deepEqual(own(cls, section), want, cls);
  assert.deepEqual(ownClass(["V", "VI"])("9"), { cls: "IX", section: "" });
  assert.equal(ownClass([])("IX"), null, "a new school keeps what its file says");

  const { owner, kids, ok } = await start(t);
  const rows = [{ name: "Reyansh Kapoor", cls: "V", section: "A", parent: "K Kapoor" }, { name: "Om Prakash", cls: "IX", section: "A", parent: "P Prakash" }, { name: "AARAV SHARMA", cls: "V", section: "A", parent: "Parent of Aarav Sharma", admission_no: "0012" }];
  const said = ok(await owner("/students/import", { rows, dryRun: true }));
  assert.deepEqual([said.add, said.update, said.renamed, said.sample.map((s) => s.cls)], [2, 1, [["V", "5"], ["IX", "9"]], ["5", "9", "5"]]);
  assert.deepEqual(ok(await owner("/students/import", { rows })), { added: 2, updated: 1 });
  const list = (await owner("/students")).body;
  assert.deepEqual([...new Set(list.map((s) => s.cls))].sort(), ["5", "6", "9"]);
  assert.equal(list.find((s) => s.id === kids.aarav).cls, "5");
});

test("the headings are found under titles, and totals are not students", () => {
  const s = openSheet([["GREEN VALLEY SCHOOL"], ["Fee defaulters as on 31/12/2026"], [], ["S.No.", "Adm. No.", "Student's Name", "Class/Sec", "Father Name", "Previous Dues", "Net Balance (Rs.)", "Due Date"],
    ["1", "0012", "Aarav Sharma", "V-A", "R Sharma", "200", "5,000.00", "10/12/2026"], ["S.No.", "Adm. No.", "Student's Name", "Class/Sec", "Father Name", "Previous Dues", "Net Balance (Rs.)", "Due Date"], ["", "", "Grand Total", "", "", "200", "5,000.00", ""]], "fees");
  assert.deepEqual(s.columns, { admission_no: 1, name: 2, cls: 3, parent: 4, pending: 6, due_date: 7 });
  assert.deepEqual(s.unsure, ["pending"]);
  assert.deepEqual(s.body.map((r) => r.no), [5]);
  assert.throws(() => openSheet([["just", "some"], ["words", "here"]], "fees"), /row of headings/);
});

test("fees follow the file, money taken here is not asked for again, and store orders stay", async (t) => {
  const s = await start(t);
  const { kids, send, balance, ok, owner } = s;
  const head = ["Adm No", "Student Name", "Class", "Section", "Balance", "Due Date"];
  const file = (aarav, diya, kabir) => [["Fee report"], head, ["12", "Aarav Sharma", "V", "A", aarav, "10/12/2026"], ["13", "Diya Patel", "V", "A", diya, ""], ["14", "KHAN KABIR", "V", "B", kabir, ""], ["", "Zoya Ali", "VI", "A", "1,000", ""], ["99", "Nobody Here", "V", "A", "700", ""]];

  const first = ok(await send("check", "fees", file("10,000", "2000.00", "0")));
  assert.equal(first.ready, true);
  assert.equal(first.count, 4);
  assert.deepEqual(first.skipped.map((x) => [x.row, x.why]), [[7, "Not in School247. Add this student first."]]);
  assert.equal(await balance(kids.aarav), 0, "checking changes nothing");
  ok(await send("save", "fees", file("10,000", "2000.00", "0")));
  assert.deepEqual([await balance(kids.aarav), await balance(kids.diya), await balance(kids.kabir), await balance(kids.zoya)], [10000, 2000, 0, 1000]);
  const account = (await owner(`/students/${kids.aarav}`)).body;
  assert.equal(account.oldestDue, "2026-12-10");
  assert.match(account.lines[0].title, /^School fees, as on /);
  assert.equal((await owner(`/students/${kids.kabir}`)).body.charged, true, "nothing pending is not the same as never charged");

  // The same file again: nothing to do.
  const again = ok(await send("check", "fees", file("10,000", "2000.00", "0")));
  assert.deepEqual([again.count, again.ready], [0, false]);
  assert.equal((await send("save", "fees", file("10,000", "2000.00", "0"))).status, 400);

  // The school takes 3,000 here and sells a 500 book here. The ERP knows of neither yet.
  await owner(`/students/${kids.aarav}/payments`, { amount: 3000, mode: "Cash" });
  await owner(`/students/${kids.aarav}/charges`, { title: "Lost book", amount: 500 });
  assert.equal(await balance(kids.aarav), 7500);
  const asked = ok(await send("check", "fees", file("10,000", "2000", "0")));
  assert.deepEqual(asked.ask.map((a) => [a.key, a.count, a.amount]), [["counted", 1, 3000]]);
  assert.equal(asked.ready, false);
  assert.equal((await send("save", "fees", file("10,000", "2000", "0"))).status, 400, "a question left open cannot be saved past");
  ok(await send("save", "fees", file("10,000", "1500", "0"), { counted: "no" }));
  assert.equal(await balance(kids.aarav), 7500, "10,000 less the 3,000 paid here, and the book");
  assert.equal(await balance(kids.diya), 1500);

  // Next time the ERP still does not have it: it is asked again, not forgotten.
  assert.deepEqual(ok(await send("check", "fees", file("10,000", "1500", "0"))).ask.map((a) => [a.key, a.amount]), [["counted", 3000]]);
  // And once the ERP has it, the file says 7,000 and settles the question by itself.
  const settled = ok(await send("check", "fees", file("7,000", "1500", "0")));
  assert.deepEqual([settled.ask, settled.count], [[], 0]);
  // A new month's fee in the ERP, which has the payment by now.
  ok(await send("save", "fees", file("9,000", "1500", "0"), { counted: "yes" }));
  assert.equal(await balance(kids.aarav), 9500);
  ok(await send("save", "fees", file("0", "1500", "0")));
  assert.equal(await balance(kids.aarav), 500, "only the book is left, however the fee was paid");

  // A cancelled receipt puts the money back on both sides.
  const [pay] = (await owner(`/students/${kids.aarav}`)).body.payments;
  await owner(`/payments/${pay.id}/cancel`, { reason: "Typed twice" });
  assert.equal(await balance(kids.aarav), 3500);
  ok(await send("save", "fees", file("3,200", "1500", "0")));
  assert.equal(await balance(kids.aarav), 3700);
});

test("a child who drops off the defaulter list is not set to paid without asking, nor one the file may be about", async (t) => {
  const { kids, send, balance, ok, add } = await start(t);
  const head = ["Admission No", "Name", "Class", "Total Fee", "Paid", "Late since"];
  ok(await send("save", "fees", [head, ["12", "Aarav Sharma", "5-A", "9000", "4000", ""], ["13", "Diya Patel", "5-A", "9000", "7000", ""], ["14", "Kabir Khan", "5-B", "9000", "8000", ""], ["", "Zoya Ali", "6-A", "9000", "6000", ""]]));
  assert.deepEqual([await balance(kids.aarav), await balance(kids.diya), await balance(kids.kabir), await balance(kids.zoya)], [5000, 2000, 1000, 3000]);

  // Diya is missing, Kabir's number now carries another child's name, and Zoya's class is not in this file.
  const list = [head, ["12", "Aarav Sharma", "5-A", "9000", "5000", ""], ["14", "Meera Nair", "5-B", "9000", "1000", ""]];
  const asked = ok(await send("check", "fees", list));
  assert.deepEqual(asked.ask.map((a) => [a.key, a.count, a.amount, a.inClasses]), [["missing", 2, 5000, 1]]);
  assert.match(asked.skipped[0].why, /Number 14 is Kabir Khan in School247, not Meera Nair/);
  const shown = async (options) => ok(await send("check", "fees", list, options)).figures.find((f) => f.label === "Total pending after this").money;
  assert.deepEqual([await shown({ missing: "classes" }), await shown({ missing: "leave" })], [8000, 10000], "the total is the whole school's, with the children this file leaves alone");
  ok(await send("save", "fees", list, { missing: "classes" }));
  assert.deepEqual([await balance(kids.aarav), await balance(kids.diya), await balance(kids.kabir), await balance(kids.zoya)], [4000, 0, 1000, 3000]);
  ok(await send("save", "fees", list, { missing: "paid" }));
  assert.deepEqual([await balance(kids.kabir), await balance(kids.zoya)], [1000, 0], "Kabir's row could not be trusted, so he is left alone");

  // One line for each month is added up, and an amount that is not one leaves the child alone.
  const months = [["Adm No", "Name", "Month", "Due Amount", "Due Date"], ["12", "Aarav Sharma", "Nov", "1000", "10/11/2026"], ["12", "Aarav Sharma", "Dec", "1500", "10/12/2026"], ["13", "Diya Patel", "Nov", "900", ""], ["13", "Diya Patel", "Dec", "ask office", ""]];
  const r = ok(await send("check", "fees", months, { missing: "leave" }));
  assert.match(r.skipped[0].why, /"ask office" is not an amount/);
  ok(await send("save", "fees", months, { missing: "leave" }));
  assert.deepEqual([await balance(kids.aarav), await balance(kids.diya)], [2500, 0]);

  // Two children with one name: the file has to say which.
  await add("Aarav Sharma", "5", "A", "77", { parent: "Someone Else", phone: "9800000077" });
  const twins = ok(await send("check", "fees", [["Name", "Class", "Balance"], ["Aarav Sharma", "5-A", "100"]], { missing: "leave" }));
  assert.match(twins.skipped[0].why, /2 students are called Aarav Sharma/);
});

test("class fees charged here are not charged a second time from the file, and only the owner may do it", async (t) => {
  const { kids, send, balance, ok, owner, person } = await start(t);
  await owner("/plans", { cls: "5", name: "Tuition", frequency: "monthly", amount: 2000 });
  const [plan] = (await owner("/plans")).body;
  await owner(`/plans/${plan.id}/generate`, { period: "Dec 2026", due_date: "2026-12-10" });
  const table = [["Adm No", "Name", "Balance"], ["12", "Aarav Sharma", "2000"], ["", "Zoya Ali", "800"]];
  const r = ok(await send("check", "fees", table));
  assert.match(r.skipped[0].why, /already charged in School247/);
  ok(await send("save", "fees", table));
  assert.deepEqual([await balance(kids.aarav), await balance(kids.zoya)], [2000, 800]);

  await owner("/users", { name: "Principal", email: "p@example.test", role: "principal", password: "test-password-2" });
  await owner("/users", { name: "Office", email: "o@example.test", role: "staff", password: "test-password-2" });
  await owner("/users", { name: "Teacher", email: "t@example.test", role: "teacher", classes: "5-A", password: "test-password-2" });
  const as = async (email) => { const p = person(); await p("/login", { email, password: "test-password-2" }); if ((await p("/me")).body.user.must_change) await p("/me/password", { current: "test-password-2", password: "test-password-3" }); return p; };
  const principal = await as("p@example.test");
  assert.equal((await send("check", "fees", table, {}, principal)).status, 403);
  assert.equal((await principal("/erp")).status, 200);
  assert.equal((await send("check", "attendance", [["Name", "Status"], ["Zoya Ali", "P"]], {}, principal)).status, 200);
  for (const email of ["o@example.test", "t@example.test"]) { const p = await as(email); assert.equal((await send("check", "attendance", table, {}, p)).status, 403); assert.equal((await p("/erp")).status, 403); }
  const other = person();
  await other("/signup", { school: "Other", name: "X", email: "x@example.test", password: "test-password-1" });
  assert.equal((await send("check", "fees", table, {}, other)).body.count, 0, "another school finds none of these students");
});

test("a monthly register and a daily list both become days", async (t) => {
  const { db, kids, send, ok, owner } = await start(t);
  const register = [["GREEN VALLEY SCHOOL"], ["Monthly attendance register : November 2026"], ["Class : V - A"], ["Adm No", "Name", "1", "2", "3", "4", "5", "6", "Present"], ["", "", "Su", "Mo", "Tu", "We", "Th", "Fr", ""],
    ["0012", "Aarav Sharma", "S", "P", "P", "A", "L", "P", "3"], ["13", "Diya Patel", "S", "P", "A", "A", "HD", "", "2"]];
  const asked = ok(await send("check", "attendance", register));
  assert.equal(asked.month, "2026-11");
  assert.deepEqual(asked.codes.map((c) => [c.code, c.means]).sort(), [["A", "absent"], ["HD", "present"], ["L", ""], ["P", "present"], ["S", "skip"]]);
  assert.equal(asked.ready, false, "L can be late or leave, so it is asked");
  // Leave the school has approved here is leave, whatever the ERP calls it.
  await owner("/leave", { student_id: kids.diya, from_date: "2026-11-03", to_date: "2026-11-03", reason: "Wedding" });
  const [leave] = (await owner("/leave")).body;
  await owner(`/leave/${leave.id}/decide`, { status: "approved" });
  const options = { codes: { L: "excused" } };
  assert.equal(ok(await send("save", "attendance", register, options)).changed, 9);
  const days = async (id) => Object.fromEntries((await owner(`/students/${id}/attendance`)).body.days.map((d) => [d.date.slice(8), d.status]));
  assert.deepEqual(await days(kids.aarav), { "02": "present", "03": "present", "04": "absent", "05": "excused", "06": "present" });
  assert.deepEqual(await days(kids.diya), { "02": "present", "03": "excused", "04": "absent", "05": "present" });
  assert.equal(ok(await send("check", "attendance", register, options)).count, 0, "the same register again changes nothing");

  // Today's list. A child absent today is news for the parent; the rule that writes to them runs at once.
  await owner("/automations/absent", { enabled: true }, "PUT");
  const list = [["Date", "Admission No.", "Student Name", "Attendance"], [indian(today()), "12", "Aarav Sharma", "Absent"], [indian(today()), "13", "Diya Patel", "Present"], [indian(day(1)), "13", "Diya Patel", "Present"]];
  const check = ok(await send("check", "attendance", list));
  assert.deepEqual([check.count, check.absentToday, check.tells], [2, 1, true]);
  assert.match(check.notes[0], /has not come yet/);
  ok(await send("save", "attendance", list));
  assert.deepEqual((await owner("/messages")).body.map((m) => m.kind), ["absent"], "one message, for today and not for November");

  // The file differs from what is here: it wins, or it does not, as the person chooses.
  const fixed = list.map((r) => r.map((c) => (c === "Absent" ? "Present" : c)));
  const differ = ok(await send("check", "attendance", fixed));
  assert.deepEqual([differ.differ, differ.count], [1, 1]);
  assert.equal(ok(await send("check", "attendance", fixed, { saved: "keep" })).count, 0);
  ok(await send("save", "attendance", fixed));
  assert.equal((await db.query("SELECT status, reason FROM attendance WHERE student_id=$1 AND date=$2", [kids.aarav, today()]))[0].reason, "Changed by an upload from the ERP");

  assert.match((await send("check", "attendance", [["Adm No", "Name", "Days Present", "Percentage"], ["12", "Aarav Sharma", "20", "90"]])).body.error, /only totals/);
  const undated = ok(await send("check", "attendance", [["Adm No", "Name", "Status"], ["12", "Aarav Sharma", "P"]]));
  assert.deepEqual(undated.ask.map((a) => a.key), ["date"]);
});

test("marks make the exam if it is not there, and never touch published results", async (t) => {
  const { kids, send, ok, owner } = await start(t);
  const wide = [["Half Yearly Examination 2026-27"], ["Roll", "Adm No", "Name", "Class", "MATHS", "English (50)", "S.St", "Total", "%", "Grade"], ["", "", "Max Marks", "", "80", "50", "", "", "", ""],
    ["1", "12", "Aarav Sharma", "V-A", "72", "41.5", "AB", "113.5", "87", "A2"], ["2", "13", "Diya Patel", "V-A", "95", "38", "66", "199", "80", "B1"], ["1", "14", "Kabir Khan", "V-B", "60", "ML", "70", "130", "70", "B1"]];
  const exam = { name: "Half yearly", date: "2026-10-12", kind: "half" };
  const first = ok(await send("check", "marks", wide));
  assert.deepEqual(first.subjects.map((x) => [x.heading, x.name, x.max, x.assumed]), [["MATHS", "Maths", 80, false], ["English (50)", "English", 50, false], ["S.St", "Social Science", 100, true]]);
  assert.equal(first.ready, false, "the exam has to be chosen");
  const options = { exam, subjects: { 6: { name: "Social Science", max: 100 } } };
  const check = ok(await send("check", "marks", wide, options));
  assert.deepEqual(check.skipped.map((x) => x.why), ["Maths: 95 is more than 80, the most it can be.", "English: \"ML\" is not a mark. Use a number, or AB for absent."]);
  assert.deepEqual(check.table.rows.map((r) => r.slice(0, 2)), [["5-A", "Will be made"], ["5-B", "Will be made"]]);
  ok(await send("save", "marks", wide, options));
  const exams = (await owner("/exams")).body;
  assert.deepEqual(exams.map((e) => [e.name, e.cls, e.section, e.kind, e.published_at]).sort(), [["Half yearly", "5", "A", "half", null], ["Half yearly", "5", "B", "half", null]]);
  const a = (await owner(`/exams/${exams.find((e) => e.section === "A").id}`)).body;
  assert.deepEqual(a.subjects, [{ subject: "English", max_marks: 50 }, { subject: "Maths", max_marks: 80 }, { subject: "Social Science", max_marks: 100 }]);
  assert.deepEqual(a.marks.filter((m) => m.student_id === kids.aarav).map((m) => [m.subject, m.score, m.absent]).sort(), [["English", 41.5, false], ["Maths", 72, false], ["Social Science", null, true]]);

  // The next file has the missing mark, written one row for each subject. The exam and its subjects are found again.
  const long = [["Exam", "Adm No", "Name", "Subject", "Max Marks", "Marks Obtained"], ["Half yearly", "13", "Diya Patel", "Mathematics", "80", "59"], ["Unit test", "13", "Diya Patel", "Mathematics", "20", "9"], ["Half yearly", "12", "Aarav Sharma", "Eng", "50", "42"]];
  assert.deepEqual(ok(await send("check", "marks", long)).ask.map((x) => [x.key, x.options]), [["fileExam", ["Half yearly", "Unit test"]]]);
  const pick = { fileExam: "Half yearly", exam };
  const second = ok(await send("check", "marks", long, pick));
  assert.deepEqual([second.count, second.differ, second.subjects.map((x) => x.name)], [2, 1, ["Maths", "English"]]);
  ok(await send("save", "marks", long, pick));
  assert.equal((await owner("/exams")).body.length, 2, "no second exam is made");

  const id = exams.find((e) => e.section === "A").id;
  ok(await owner(`/exams/${id}/publish`, {}));
  const late = long.map((r) => r.map((c) => (c === "59" ? "60" : c)));
  const locked = ok(await send("check", "marks", late, pick));
  assert.deepEqual([locked.count, locked.ready], [0, false]);
  assert.match(locked.skipped[0].why, /already published, and 1 mark would change/);

  // Out of a different total than the exam here: 40 out of 100 is not 40 out of 80.
  const scale = ok(await send("check", "marks", [["Adm No", "Name", "Maths (100)"], ["14", "Kabir Khan", "40"]], { exam }));
  assert.match(scale.skipped[0].why, /out of 80 in School247 and out of 100 in the file/);
  const single = ok(await send("check", "marks", [["Adm No", "Name", "Marks"], ["14", "Kabir Khan", "40"]], { exam }));
  assert.deepEqual([single.ready, single.subjects[0].name], [false, ""]);
  assert.equal(ok(await send("check", "marks", [["Adm No", "Name", "Marks"], ["14", "Kabir Khan", "40"]], { exam, subjects: { 2: { name: "Hindi", max: 50 } } })).ready, true);
});

test("a whole school's file is read and saved in one go, and columns can be pointed out by hand", async (t) => {
  const { db, send, ok, owner } = await start(t);
  const [{ id: school }] = await db.query("SELECT id FROM schools");
  await db.query(`INSERT INTO students (school_id, name, cls, section, parent, admission_no, share_token)
    SELECT $1, 'Child Number ' || n, (n % 10 + 1)::text, 'A', 'Parent ' || n, (1000 + n)::text, 'big-' || n FROM generate_series(1, 1200) AS n`, [school]);
  const rows = Array.from({ length: 1200 }, (_, i) => i + 1);
  const register = [["Attendance November 2026"], ["Adm No", "Name", ...Array.from({ length: 30 }, (_, i) => String(i + 1))], ...rows.map((n) => [String(1000 + n), `Child Number ${n}`, ...Array.from({ length: 30 }, (_, d) => ((d + 1) % 7 === 1 ? "H" : (n + d) % 19 ? "P" : "A"))])];
  const from = Date.now();
  assert.equal(ok(await send("check", "attendance", register)).figures[0].value, "1200");
  assert.equal(ok(await send("save", "attendance", register)).changed, 1200 * 25);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM attendance"))[0].n, 1200 * 25);
  assert.ok(Date.now() - from < 20000, `took ${Date.now() - from} ms`);

  const fees = [["Adm No", "Name", "Amount in hand", "Something else"], ...rows.map((n) => [String(1000 + n), `Child Number ${n}`, "1", String(n % 3 ? 0 : 500)])];
  assert.deepEqual(ok(await send("check", "fees", fees)).ask, [{ key: "columns", fields: ["pending"] }]);
  const options = { columns: { pending: 3 } };
  ok(await send("save", "fees", fees, options));
  assert.equal((await owner("/dashboard")).body.balance, 400 * 500);
  const log = (await owner("/erp")).body;
  assert.deepEqual(log.uploads.map((u) => [u.kind, u.file, u.who]), [["fees", "erp.xlsx", "Owner"], ["attendance", "erp.xlsx", "Owner"]]);
  assert.ok(log.last.fees && log.last.attendance);
});
