import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { openDb } from "../server/local-db.js";
import { openEmbedded } from "../server/db.js";
import { openEmbedded as openPrevious } from "../fixtures/schema-v2.js";
import { createApp } from "../server/app.js";
import { addMonths } from "../server/fees.js";
import { today } from "../server/util.js";

let db, server, base, owner, other, teacher, office;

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
  const email = `p2-${role}@example.test`;
  await owner("POST", "/users", { name: role, email, role, password: "test-password-2", ...extra });
  const c = client();
  await c("POST", "/login", { email, password: "test-password-2" });
  return c;
};

let kid, sib;
before(async () => {
  db = await openDb();
  server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await signup("Epsilon School", "e@example.test");
  other = await signup("Zeta School", "z@example.test");
  kid = (await owner("POST", "/students", { name: "Kid", cls: "3", section: "A", parent: "Mum", phone: "9800000021", discount_percent: 10 })).body.id;
  sib = (await owner("POST", "/students", { name: "Sib", cls: "4", parent: "Mum", phone: "9800000021" })).body.id;
  teacher = await login("teacher", { classes: "3-A" });
  office = await login("staff");
});
after(async () => {
  server.close();
  await db.close();
});

test("enquiry pipeline: duplicates, follow-ups, history, lost reason and admission", async () => {
  const enquiry = { child: "Nia", cls: "1", parent: "Om", phone: "9800000022", source: "Walk-in" };
  assert.equal((await office("POST", "/leads", enquiry)).status, 200);
  assert.equal((await office("POST", "/leads", enquiry)).status, 409);
  let [lead] = (await owner("GET", "/leads")).body;
  assert.equal(lead.follow_up, today());
  assert.equal(lead.owner, "staff");
  await office("POST", `/leads/${lead.id}/events`, { kind: "call", note: "Will visit", follow_up: "2027-01-05" });
  [lead] = (await owner("GET", "/leads")).body;
  assert.deepEqual([lead.status, lead.follow_up], ["contacted", "2027-01-05"]);
  assert.equal((await office("PUT", `/leads/${lead.id}`, { status: "lost" })).status, 400, "a reason is required");
  assert.equal((await office("PUT", `/leads/${lead.id}`, { owner_id: 999999 })).status, 400);
  assert.equal((await other("PUT", `/leads/${lead.id}`, { status: "offered" })).status, 404);
  assert.equal((await other("GET", `/leads/${lead.id}/events`)).body.length, 0);
  assert.equal((await office("PUT", `/leads/${lead.id}`, { status: "documents" })).status, 200);
  assert.equal((await office("PUT", `/leads/${lead.id}`, { status: "admitted", section: "b", admission_no: "N9" })).status, 200);
  const nia = (await owner("GET", "/students")).body.find((s) => s.name === "Nia");
  assert.deepEqual([nia.section, nia.admission_no], ["B", "N9"]);
  assert.equal((await owner("GET", `/leads/${lead.id}/events`)).body.length, 4);
  assert.equal((await owner("GET", "/leads/report")).body.sources[0].admitted, 1);
});

test("attendance: statuses, repeat submissions, corrections and teacher limits", async () => {
  assert.equal((await teacher("POST", "/attendance", { records: { [kid]: "late" } })).body.added, 1);
  assert.deepEqual((await teacher("POST", "/attendance", { records: { [kid]: "late" } })).body, { ok: true, added: 0, corrected: 0 });
  assert.equal((await teacher("POST", "/attendance", { records: { [kid]: "absent" } })).status, 409);
  assert.equal((await teacher("POST", "/attendance", { records: { [kid]: "absent" }, reason: "Marked wrongly" })).body.corrected, 1);
  assert.equal((await teacher("POST", "/attendance", { records: { [kid]: "present" }, date: "2026-01-05" })).status, 403);
  assert.equal((await office("POST", "/attendance", { records: { [kid]: "present" }, date: "2026-01-05" })).status, 200);
  assert.equal((await office("POST", "/attendance", { records: { [kid]: "present" }, date: "2999-01-01" })).status, 400);
  assert.equal((await office("POST", "/attendance", { records: { [kid]: "gone" } })).status, 400);
  const history = (await owner("GET", `/students/${kid}/attendance`)).body;
  assert.deepEqual([history.count.absent, history.count.present], [1, 1]);
  assert.equal((await owner("GET", "/audit")).body.filter((e) => e.action === "attendance.corrected").length, 1);
  await owner("PUT", "/school", { name: "Epsilon School", lang: "en", attendance_cutoff: "00:00" });
  assert.equal((await teacher("POST", "/attendance", { records: { [kid]: "absent" } })).status, 403);
});

test("leave: overlap refused, decided once, shown on the register", async () => {
  const request = { student_id: kid, from_date: today(), reason: "Fever" };
  assert.equal((await office("POST", "/leave", request)).status, 200);
  assert.equal((await office("POST", "/leave", request)).status, 409);
  assert.equal((await other("POST", "/leave", request)).status, 404);
  const [r] = (await office("GET", "/leave")).body;
  assert.equal((await other("POST", `/leave/${r.id}/decide`, { status: "approved" })).status, 404);
  // A teacher of another class cannot decide it. The child's own class teacher can; that is tested with the other features.
  await owner("POST", "/users", { name: "Other teacher", email: "p2-other-teacher@example.test", role: "teacher", classes: "9", password: "test-password-2" });
  const elsewhere = client();
  await elsewhere("POST", "/login", { email: "p2-other-teacher@example.test", password: "test-password-2" });
  assert.equal((await elsewhere("POST", `/leave/${r.id}/decide`, { status: "approved" })).status, 403);
  assert.equal((await office("POST", `/leave/${r.id}/decide`, { status: "approved" })).status, 200);
  assert.equal((await office("POST", `/leave/${r.id}/decide`, { status: "rejected" })).status, 404);
  assert.deepEqual((await teacher("GET", "/attendance?view=full")).body.onLeave, [kid]);
});

test("fees: instalments add up, billing twice does nothing, waivers, charges and references", async () => {
  assert.equal(addMonths("2027-01-31", 1), "2027-02-28");
  await owner("POST", "/plans", { cls: "3", name: "Tuition", frequency: "annual", amount: 1000 });
  const [plan] = (await owner("GET", "/plans")).body;
  const bill = { period: "2027-28", due_date: "2027-01-10", instalments: 3 };
  assert.equal((await office("POST", `/plans/${plan.id}/generate`, bill)).status, 403);
  assert.equal((await owner("POST", `/plans/${plan.id}/generate`, bill)).body.billed, 1);
  assert.equal((await owner("POST", `/plans/${plan.id}/generate`, { ...bill, instalments: 1 })).body.billed, 0);
  let account = (await owner("GET", `/students/${kid}`)).body;
  assert.equal(account.lines.length, 3);
  assert.equal(account.balance, 900, "10% discount across the instalments");
  const [first] = account.lines;
  assert.equal((await office("POST", `/dues/${first.id}/waive`, { amount: 1, reason: "x" })).status, 403);
  assert.equal((await other("POST", `/dues/${first.id}/waive`, { amount: 1, reason: "x" })).status, 404);
  assert.equal((await owner("POST", `/dues/${first.id}/waive`, { amount: 5000, reason: "x" })).status, 400);
  assert.equal((await owner("POST", `/dues/${first.id}/waive`, { amount: 100, reason: "Staff child" })).status, 200);
  assert.equal((await owner("POST", `/students/${kid}/charges`, { title: "Lost book", amount: 50 })).status, 200);
  account = (await owner("GET", `/students/${kid}`)).body;
  assert.equal(account.balance, 850);
  const pay = { amount: 10, mode: "Bank transfer", ref: "UTR123" };
  assert.equal((await office("POST", `/students/${kid}/payments`, pay)).status, 200);
  assert.equal((await office("POST", `/students/${kid}/payments`, { ...pay, ref: "utr123" })).status, 409);
  const report = (await owner("GET", "/reports/fees")).body;
  assert.equal(report.heads.find((h) => h.name === "Tuition").waived, 100);
  assert.equal(report.collected.reduce((t, x) => t + x.total, 0), 10);
});

test("notices reach the right classes, once per family", async () => {
  assert.equal((await office("POST", "/notices", { title: "T", body: "B" })).status, 403);
  await owner("POST", "/notices", { title: "Everyone", body: "Holiday" });
  await owner("POST", "/notices", { title: "Class four", body: "Trip", audience: "4" });
  const [four, all] = (await owner("GET", "/notices")).body;
  const tokenOf = async (id) => (await owner("GET", `/students/${id}`)).body.student.share_token;
  const titles = async (id) => (await client()("GET", `/public/statement/${await tokenOf(id)}`)).body.notices.map((n) => n.title);
  assert.deepEqual(await titles(kid), ["Everyone"]);
  assert.deepEqual(await titles(sib), ["Class four", "Everyone"]);
  const send = async (notice) => (await owner("POST", "/messages/preview", { kind: "notice", ids: [kid, sib], notice_id: notice.id })).body.drafts;
  assert.equal((await send(all)).length, 1);
  assert.match((await send(four))[0].body, /Trip/);
  assert.equal((await other("POST", "/messages/preview", { kind: "notice", ids: [kid], notice_id: all.id })).status, 404);
  await owner("POST", `/notices/${all.id}/withdraw`);
  assert.deepEqual(await titles(kid), []);
  const dash = (await owner("GET", "/dashboard")).body;
  assert.equal(dash.attendance.absent, 1);
  assert.ok(dash.recent.length);
});

test("the previous release upgrades without losing anything", async () => {
  const lite = new PGlite();
  const old = await openPrevious(lite);
  await old.query("INSERT INTO schools (name, slug) VALUES ('Old','old')");
  await old.query("INSERT INTO students (school_id, name, cls, parent, share_token) VALUES (1,'Kid','2','Mum','t')");
  await old.query("INSERT INTO leads (school_id, child, cls, parent, source, status, created) VALUES (1,'A','1','B','Walk-in','visit','2026-01-01')");
  await old.query("INSERT INTO attendance (school_id, student_id, date, present) VALUES (1,1,'2026-01-01',FALSE)");
  await openEmbedded(lite);
  const up = await openEmbedded(lite);
  assert.equal((await up.query("SELECT status FROM attendance"))[0].status, "absent");
  assert.equal((await up.query("SELECT status FROM leads"))[0].status, "visit");
  await up.query("UPDATE leads SET status='offered'");
  await lite.close();
});
