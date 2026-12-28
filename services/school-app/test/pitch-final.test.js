/* The online admission application, and the report written from the month's figures. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

async function start(t, options = {}) {
  const db = await openDb();
  const server = createApp({ db, env: {}, ...options }).listen(0, "127.0.0.1");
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
  await owner("/signup", { school: "Apply School", name: "Owner", email: "owner@example.test", password: "test-password-1" });
  return { owner, person };
}

test("a parent applies for admission from the school's public page", async (t) => {
  const s = await start(t);
  const slug = (await s.owner("/me")).body.school.slug;
  const visitor = s.person();
  const form = { child: "Ira Bhatt", cls: "3", parent: "Sunita Bhatt", phone: "9800000009", note: "Do you have a bus from Lake Colony?" };

  // First she only asks. Later she applies: the same enquiry moves to Applied, it is not written twice.
  assert.equal((await visitor(`/public/enquiry/${slug}`, form)).status, 200);
  assert.deepEqual((await s.owner("/leads")).body.map((l) => [l.child, l.status, l.source, l.applied_online]), [["Ira Bhatt", "new", "Website form", false]]);
  assert.equal((await visitor(`/public/enquiry/${slug}`, { ...form, apply: true, dob: "2999-01-01", address: "12 Lake Road" })).status, 400, "a date of birth in the future");
  assert.equal((await visitor(`/public/enquiry/${slug}`, { ...form, apply: true, dob: "2018-04-12" })).status, 400, "an address is needed to apply");
  assert.equal((await visitor(`/public/enquiry/${slug}`, { ...form, apply: true, dob: "2018-04-12", previous_school: "Little Stars", address: "12 Lake Road, Jaipur", email: "sunita@example.test" })).status, 200);
  const leads = (await s.owner("/leads")).body;
  assert.deepEqual(leads.map((l) => [l.child, l.status, l.dob, l.previous_school, l.address, l.email, l.applied_online]), [["Ira Bhatt", "applied", "2018-04-12", "Little Stars", "12 Lake Road, Jaipur", "sunita@example.test", true]]);

  // A new family that applies straight away starts at Applied.
  assert.equal((await visitor(`/public/enquiry/${slug}`, { child: "Om Jain", cls: "1", parent: "Ritu Jain", phone: "9800000010", apply: true, dob: "2020-08-01", address: "4 Temple Street" })).status, 200);
  const om = (await s.owner("/leads")).body.find((l) => l.child === "Om Jain");
  assert.deepEqual([om.status, om.source, om.applied_online], ["applied", "Online application", true]);
  // The office admits the child from the application in one step, as before.
  assert.equal((await s.owner(`/leads/${om.id}`, { status: "admitted", section: "A" }, "PUT")).status, 200);
  assert.equal((await s.owner("/students")).body.some((x) => x.name === "Om Jain" && x.cls === "1"), true);
});

test("the month's figures are written up in words, from numbers only", async (t) => {
  let asked = null;
  const assistant = { async create(params) { asked = params; return { stop_reason: "end_turn", content: [{ type: "text", text: "Fees are coming in well.\n\nClass 5-A needs a call about overdue fees.\n\n1. Remind parents. 2. Mark attendance. 3. Publish results." }] }; } };
  const s = await start(t, { assistant });
  const id = (await s.owner("/students", { name: "Asha Verma", cls: "5", section: "A", parent: "Meena Verma", phone: "9800000001" })).body.id;
  await s.owner(`/students/${id}/charges`, { title: "Tuition", amount: 5000, due_date: "2020-01-01" });
  await s.owner(`/students/${id}/payments`, { amount: 2000, mode: "Cash" });

  const report = await s.owner("/analytics/report", {});
  assert.equal(report.status, 200);
  assert.match(report.body.text, /Fees are coming in well/);
  // The assistant was given the figures, and nobody's name or phone number.
  const sent = JSON.stringify(asked.messages);
  assert.match(sent, /\\"fees_received_this_month\\":2000/);
  assert.match(sent, /\\"fees_overdue\\":3000/);
  assert.match(sent, /\\"class\\":\\"5-A\\"/);
  assert.equal(/Asha|Meena|9800000001/.test(sent), false);
  assert.match(asked.system, /plain English/);

  // Only the owner and principal may ask for it.
  await s.owner("/users", { name: "Farah", email: "farah@example.test", password: "test-password-2", role: "staff" });
  const office = s.person();
  await office("/login", { email: "farah@example.test", password: "test-password-2" });
  assert.equal((await office("/analytics/report", {})).status, 403);
});

test("without the AI key the written report says so, and the charts still work", async (t) => {
  const s = await start(t, { assistant: null });
  assert.equal((await s.owner("/analytics")).status, 200);
  const r = await s.owner("/analytics/report", {});
  assert.equal(r.status, 503);
  assert.match(r.body.error, /AI key/);
});
