/* Unusual and hostile input. Each check says what must happen. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { today } from "../server/util.js";

test("edge cases", async () => {
  const db = await openDb();
  const server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    let cookie = "";
    return async (method, path, body, raw) => {
      const res = await fetch(base + "/api" + path, { method, headers: { cookie, ...(method === "GET" ? {} : { "Content-Type": "application/json" }) },
        body: method === "GET" ? undefined : raw !== undefined ? raw : JSON.stringify(body || {}) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { s: res.status, b: await res.json().catch(() => null) };
    };
  };
  const results = [];
  const check = async (area, name, fn) => {
    try { const [ok, got] = await fn(); results.push({ area, name, ok, got }); }
    catch (e) { results.push({ area, name, ok: false, got: "crash: " + e.message }); }
  };
  const say = (r) => `${r.s} ${r.b?.error || ""}`.trim();
  const expect = (r, ...codes) => [codes.includes(r.s), say(r)];
  const log = console.error; console.error = () => {};

  const owner = client();
  await owner("POST", "/signup", { school: "Probe School", name: "Owner", email: "o@example.test", password: "test-password-1" });
  const day = today();
  const add = async (extra) => owner("POST", "/students", { name: "A", cls: "5", section: "A", parent: "P", phone: "9800000001", ...extra });
  const kid = (await add({ name: "Kid" })).b.id;
  const balance = async (id) => (await owner("GET", `/students/${id}`)).b.balance;
  const charge = (id, amount, title = "Fee") => owner("POST", `/students/${id}/charges`, { title, amount, due_date: day });

  await check("Input", "Request with an empty body", async () => expect(await client()("POST", "/login", undefined, ""), 400, 401));
  await check("Input", "Request body that is not valid JSON", async () => expect(await client()("POST", "/login", undefined, "{bad"), 400));
  await check("Input", "Hidden null character in a name", async () => expect(await add({ name: "Nu\u0000ll", phone: "9800000002" }), 400, 200));
  await check("Input", "Name longer than 100 characters", async () => expect(await add({ name: "x".repeat(101) }), 400));
  await check("Input", "Student number that is not a number", async () => expect(await owner("GET", "/students/abc"), 400));
  await check("Input", "Very large student number", async () => expect(await owner("GET", "/students/99999999999"), 400, 404));
  await check("Students", "Phone number with too few digits", async () => expect(await add({ name: "Short", phone: "123" }), 400));
  await check("Students", "Date of birth in the future", async () => expect(await add({ name: "Future", dob: "2030-01-01" }), 400));
  await check("Students", "Two children with the same name and class, no phone, different parents", async () => {
    await add({ name: "Rahul", parent: "Suresh", phone: "" });
    return expect(await add({ name: "Rahul", parent: "Mahesh", phone: "" }), 200);
  });
  await check("Students", "The very same student entered twice", async () => expect(await add({ name: "Kid" }), 409));
  await check("Import", "Pending fee typed as 1,500", async () => expect(await owner("POST", "/students/import", { rows: [{ name: "Comma", cls: "5", parent: "P", opening_due: "1,500" }] }), 200));
  await check("Import", "Date typed the Indian way (05/01/2027)", async () => expect(await owner("POST", "/students/import", { rows: [{ name: "IndianDate", cls: "5", parent: "P", opening_due: "10", due_date: "05/01/2027" }] }), 200));
  await check("Import", "Impossible date 31/02/2027", async () => expect(await owner("POST", "/students/import", { rows: [{ name: "BadDate", cls: "5", parent: "P", due_date: "31/02/2027" }] }), 400));
  await check("Import", "A row that is not an object", async () => expect(await owner("POST", "/students/import", { rows: [null] }), 400));

  await charge(kid, 1000);
  const pay = (body, id = kid) => owner("POST", `/students/${id}/payments`, { mode: "Cash", ...body });
  for (const [label, amount] of [["zero", 0], ["negative", -5], ["a fraction", 10.5], ["more than is owed", 1001], ["text", "abc"]]) {
    await check("Fees", `Payment of ${label}`, async () => expect(await pay({ amount }), 400));
  }
  await check("Fees", "Payment dated in the future", async () => expect(await pay({ amount: 1, date: "2030-01-01" }), 400));
  await check("Fees", "Two payments of the full balance at the same moment", async () => {
    const id = (await add({ name: "Twice", phone: "9800000003" })).b.id; await charge(id, 500);
    const [a, b] = await Promise.all([pay({ amount: 500 }, id), pay({ amount: 500 }, id)]);
    return [[a.s, b.s].sort().join() === "200,400", `${a.s},${b.s}`];
  });
  await check("Fees", "Waiving more than is still unpaid", async () => {
    const id = (await add({ name: "Waive", phone: "9800000004" })).b.id; await charge(id, 1000);
    await pay({ amount: 800 }, id);
    const due = (await owner("GET", `/students/${id}`)).b.lines[0].id;
    const r = await owner("POST", `/dues/${due}/waive`, { amount: 900, reason: "x" });
    return expect(r, 400);
  });
  await check("Fees", "Fee plan written as 'Class 5' bills class 5", async () => {
    await owner("POST", "/plans", { cls: "Class 5", name: "Tuition", frequency: "monthly", amount: 100 });
    const plan = (await owner("GET", "/plans")).b.find((p) => p.name === "Tuition");
    const r = await owner("POST", `/plans/${plan.id}/generate`, { period: "Jan", due_date: day });
    return [r.b.billed > 0, `billed ${r.b.billed} students`];
  });
  await check("Fees", "Billing the same month twice", async () => {
    const plan = (await owner("GET", "/plans")).b.find((p) => p.name === "Tuition");
    const r = await owner("POST", `/plans/${plan.id}/generate`, { period: "Jan", due_date: day });
    return [r.b.billed === 0, `billed ${r.b.billed}`];
  });
  await check("Notices", "Notice for 'Class 5' reaches class 5", async () => {
    await owner("POST", "/notices", { title: "T", body: "B", audience: "Class 5" });
    const n = (await owner("GET", "/notices")).b[0];
    const r = await owner("POST", "/messages/preview", { kind: "notice", ids: [kid], notice_id: n.id });
    return [r.b.drafts?.length === 1, `${r.b.drafts?.length} parent(s) reached`];
  });
  await check("Notices", "Notice for a class that does not exist", async () => expect(await owner("POST", "/notices", { title: "T2", body: "B", audience: "99-Z" }), 400));
  await check("Notices", "Notice whose last day has already passed", async () => expect(await owner("POST", "/notices", { title: "T3", body: "B", expires_on: "2020-01-01" }), 400));

  await check("Attendance", "Attendance for a future date", async () => expect(await owner("POST", "/attendance", { date: "2030-01-01", records: { [kid]: "present" } }), 400));
  await check("Attendance", "Changing saved attendance without a reason", async () => {
    await owner("POST", "/attendance", { records: { [kid]: "present" } });
    return expect(await owner("POST", "/attendance", { records: { [kid]: "absent" } }), 409);
  });
  await check("Exams", "Marks typed as 0x10", async () => {
    await owner("POST", "/exams", { name: "E", cls: "5", section: "A", date: day, subjects: "Maths:50" });
    const e = (await owner("GET", "/exams")).b[0].id;
    return expect(await owner("PUT", `/exams/${e}/marks`, { marks: [{ student_id: kid, subject: "Maths", score: "0x10" }] }), 400);
  });
  await check("Exams", "Decimal marks add up cleanly (0.1 + 0.2)", async () => {
    await owner("POST", "/exams", { name: "Dec", cls: "7", section: "A", date: day, subjects: "Art:10, Craft:10" });
    const id = (await add({ name: "Seven", cls: "7", phone: "9800000005" })).b.id;
    const e = (await owner("GET", "/exams")).b.find((x) => x.name === "Dec").id;
    await owner("PUT", `/exams/${e}/marks`, { marks: [{ student_id: id, subject: "Art", score: 0.1 }, { student_id: id, subject: "Craft", score: 0.2 }] });
    const { resultFor } = await import("../server/academics.js");
    const school = (await db.query("SELECT school_id FROM students WHERE id=$1", [id]))[0].school_id;
    const r = await resultFor(db.query, school, e, id);
    return [r.total === 0.3, `total shown as ${r.total}`];
  });
  await check("Exams", "Subject listed twice", async () => expect(await owner("POST", "/exams", { name: "D", cls: "5", date: day, subjects: "Maths:5, maths:5" }), 400));
  await check("Sign in", "Same email registered twice at the same moment", async () => {
    const body = { name: "T", email: "twin@example.test", password: "test-password-2", role: "staff" };
    const [a, b] = await Promise.all([owner("POST", "/users", body), owner("POST", "/users", body)]);
    return [[a.s, b.s].sort().join() === "200,409", `${a.s},${b.s}`];
  });
  await check("Sign in", "Staff signing in many times from one school connection", async () => {
    let last;
    for (let i = 0; i < 12; i++) last = await client()("POST", "/login", { email: "o@example.test", password: "test-password-1" });
    return expect(last, 200);
  });
  await check("Sign in", "Guessing a password many times", async () => {
    let last;
    for (let i = 0; i < 12; i++) last = await client()("POST", "/login", { email: "o@example.test", password: "wrong-password" });
    return expect(last, 429);
  });
  const other = client();
  await other("POST", "/signup", { school: "Other School", name: "O2", email: "o2@example.test", password: "test-password-1" });
  await check("Privacy", "Another school opening this student", async () => expect(await other("GET", `/students/${kid}`), 404));
  await check("Privacy", "Another school taking a payment for this student", async () => expect(await other("POST", `/students/${kid}/payments`, { amount: 1, mode: "Cash" }), 404));
  await check("Privacy", "Visitor who is not signed in", async () => expect(await client()("GET", "/students"), 401));

  console.error = log;
  server.close(); await db.close();
  assert.equal(results.length, 38);
  assert.deepEqual(results.filter((r) => !r.ok).map((r) => `${r.name}: ${r.got}`), []);
});
