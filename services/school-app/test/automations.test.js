import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { today } from "../server/util.js";

const shift = (day, by) => new Date(Date.parse(day + "T00:00:00Z") + by * 864e5).toISOString().slice(0, 10);

test("automations do nothing until switched on, then write each message once and keep a history", async (t) => {
  const db = await openDb();
  const server = createApp({ db, env: { CRON_SECRET: "test-cron-secret" } }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const client = () => {
    let cookie = "";
    return async (path, body, method = body ? "POST" : "GET") => {
      const res = await fetch(base + path, { method, headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: res.status, body: await res.json() };
    };
  };
  const on = today();
  const owner = client();
  await owner("/signup", { school: "Auto School", name: "Owner", email: "auto@example.test", password: "test-password-1" });
  const add = async (name, cls, phone) => (await owner("/students", { name, cls, parent: `${name} parent`, phone })).body.id;
  const [late, soon, absent] = [await add("Late", "5", "5000000501"), await add("Soon", "5", "5000000502"), await add("Absent", "6", "5000000503")];
  await add("Nophone", "6", "");
  await owner(`/students/${late}/charges`, { title: "Tuition", amount: 3000, due_date: shift(on, -10) });
  await owner(`/students/${soon}/charges`, { title: "Tuition", amount: 2000, due_date: shift(on, 2) });
  await owner("/users", { name: "Mrs Rao", email: "a-rao@example.test", role: "teacher", classes: "5", password: "test-password-2", phone: "5000000601" });
  await owner("/users", { name: "Mr Sen", email: "a-sen@example.test", role: "teacher", classes: "6", password: "test-password-3" });
  await owner("/leads", { child: "Old enquiry", cls: "1", parent: "P", phone: "5000000701", source: "Walk-in", follow_up: "" });
  await db.query("UPDATE leads SET created=$1, follow_up='' WHERE child='Old enquiry'", [shift(on, -3)]);
  // Class 6 marks attendance, with one child absent. Class 5 does not.
  await owner("/attendance", { records: { [absent]: "absent" } });

  const kinds = async () => (await owner("/messages")).body.map((m) => m.kind).sort();
  const run = async () => (await owner("/automations/run", {})).body.results;
  assert.deepEqual(await run(), [], "everything is off to begin with");
  assert.deepEqual(await kinds(), []);
  const page = (await owner("/automations")).body;
  assert.deepEqual([page.list.length, page.list.some((a) => a.enabled), page.pipeline.mode, page.scheduled], [7, false, "link", true]);

  for (const a of page.list) assert.equal((await owner(`/automations/${a.key}`, { enabled: true }, "PUT")).status, 200);
  assert.equal((await owner("/automations/nonsense", { enabled: true }, "PUT")).status, 400);
  const first = Object.fromEntries((await run()).map((r) => [r.key, r]));
  assert.deepEqual(Object.keys(first).sort(), page.list.map((a) => a.key).sort());
  assert.deepEqual([first.absent.count, first.fee_reminder.count, first.fee_due_soon.count, first.enquiry_followup.count], [1, 1, 1, 1]);
  // Class 5 is not marked: its teacher has a phone and is nudged. Mr Sen has none, but his class is marked.
  assert.match(first.attendance_nudge.result, /1 class not marked \(5\)\. Wrote 1 nudge\./);
  assert.match(first.weekly_summary.result, /Fees overdue now: ₹3,000 from 1 student/);
  assert.deepEqual(await kinds(), ["absent", "due_soon", "nudge", "reminder", "summary"].sort().filter((k) => k !== "summary"), "the owner has no phone, so the summary is kept in the history only");
  const messages = (await owner("/messages")).body;
  assert.match(messages.find((m) => m.kind === "due_soon").body, /due on .* Total pending: ₹2,000/);
  assert.equal(messages.find((m) => m.kind === "nudge").recipient, "Mrs Rao");
  assert.equal((await owner("/leads")).body.find((l) => l.child === "Old enquiry").follow_up, on);

  // A second run the same day writes nothing new.
  assert.deepEqual(await run(), []);
  assert.equal((await owner("/messages")).body.length, 4);
  // A child marked absent later is picked up without waiting, through the attendance save itself.
  await owner("/attendance", { records: { [soon]: "absent", [late]: "present" } });
  assert.equal((await owner("/messages")).body.filter((m) => m.kind === "absent").length, 2);
  const history = (await owner("/automations")).body.history;
  assert.ok(history.some((r) => r.key === "weekly_summary") && history.every((r) => r.count > 0 || r.key === "weekly_summary"));

  // The timer needs its secret; office staff and other schools cannot touch the rules.
  assert.equal((await fetch(base + "/cron/automations")).status, 401);
  assert.equal((await fetch(base + "/cron/automations", { headers: { authorization: "Bearer wrong" } })).status, 401);
  const cron = await fetch(base + "/cron/automations", { headers: { authorization: "Bearer test-cron-secret" } });
  assert.deepEqual([cron.status, (await cron.json()).schools], [200, 1]);
  await owner("/users", { name: "Clerk", email: "a-clerk@example.test", role: "staff", password: "test-password-4" });
  const clerk = client();
  await clerk("/login", { email: "a-clerk@example.test", password: "test-password-4" });
  assert.equal((await clerk("/automations")).status, 403);
  assert.equal((await clerk("/automations/absent", { enabled: false }, "PUT")).status, 403);
  const other = client();
  await other("/signup", { school: "Other", name: "O", email: "a-other@example.test", password: "test-password-5" });
  assert.deepEqual((await other("/automations")).body.history, []);
  assert.deepEqual((await other("/messages")).body, []);
});

test("without a secret the timer stays closed", async (t) => {
  const db = await openDb();
  const server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/cron/automations`, { headers: { authorization: "Bearer " } });
  assert.equal(res.status, 401);
});
