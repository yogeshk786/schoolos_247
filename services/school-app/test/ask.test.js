import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

/* Stands in for Claude: each question plays a fixed list of tool calls, and records what it was sent. */
function fake() {
  const self = { sent: [], script: [] };
  self.create = async (params) => {
    self.sent.push(structuredClone(params));
    const call = self.script.shift();
    return call
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${self.sent.length}`, name: call[0], input: call[1] }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "Here you go." }] };
  };
  return self;
}

async function start(t, assistant) {
  const db = await openDb();
  const server = createApp({ db, env: {}, assistant }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const client = () => {
    let cookie = "";
    return async (path, body) => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method: body ? "POST" : "GET", headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: res.status, body: await res.json() };
    };
  };
  return client;
}

test("Ask proposes changes but never makes them, and Today lists what is waiting", async (t) => {
  const ai = fake();
  const client = await start(t, ai);
  const owner = client();
  await owner("/signup", { school: "Ask School", name: "Owner", email: "ask@example.test", password: "test-password-1" });
  const id = (await owner("/students", { name: "Ravi Kumar", cls: "5", section: "A", parent: "Suresh Kumar", phone: "5000000123" })).body.id;
  await owner(`/students/${id}/charges`, { title: "Books", amount: 3000, due_date: "2020-01-01" });

  let today = (await owner("/today")).body;
  assert.deepEqual([today.overdue.count, today.overdue.amount, today.overdue.remind, today.unmarked], [1, 3000, [id], ["5-A"]]);
  await owner("/messages/approve", { kind: "reminder", ids: [id] });
  assert.deepEqual((await owner("/today")).body.overdue.remind, [], "not reminded twice in a week");
  await owner("/attendance", { records: { [id]: "absent" } });
  const after = (await owner("/today")).body;
  assert.deepEqual([after.absent.tell, after.streak, after.classes, after.marked], [[id], 1, 1, 1]);

  ai.script = [["find_students", { query: "ravi" }], ["propose_payment", { student_id: id, amount: 2000, mode: "Cash", reference: "" }]];
  const asked = (await owner("/ask", { question: "Ravi's father paid 2000 cash" })).body;
  assert.equal(asked.proposals.length, 1);
  assert.match(asked.proposals[0].summary, /₹2,000 paid by Cash for Ravi Kumar, Class 5-A.*₹1,000/);
  assert.equal((await owner(`/students/${id}`)).body.balance, 3000, "nothing is written until Yes");
  assert.ok(!JSON.stringify(ai.sent).includes("5000000123"), "phone numbers are not sent to the model");
  const { path, body } = asked.proposals[0];
  assert.equal((await owner(path, body)).status, 200);
  assert.equal((await owner(`/students/${id}`)).body.balance, 1000);

  ai.sent = [];
  ai.script = [["propose_payment", { student_id: id, amount: 99999, mode: "Cash", reference: "" }], ["propose_payment", { student_id: 424242, amount: 1, mode: "Cash", reference: "" }]];
  assert.deepEqual((await owner("/ask", { question: "too much" })).body.proposals, []);
  const errors = ai.sent.at(-1).messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.is_error).map((b) => b.content);
  assert.equal(errors.length, 2, "bad amounts and unknown students are refused");

  // Office staff may take money but not message parents; another school's student cannot be reached.
  await owner("/users", { name: "Clerk", email: "clerk@example.test", role: "staff", password: "test-password-2" });
  const clerk = client();
  await clerk("/login", { email: "clerk@example.test", password: "test-password-2" });
  ai.script = [["propose_notice", { title: "Holiday", body: "Closed Friday", classes: "" }], ["propose_reminders", { student_ids: [id] }]];
  assert.deepEqual((await clerk("/ask", { question: "send notice" })).body.proposals, []);
  const other = client();
  await other("/signup", { school: "Other", name: "O", email: "other@example.test", password: "test-password-3" });
  ai.script = [["propose_payment", { student_id: id, amount: 1, mode: "Cash", reference: "" }]];
  assert.deepEqual((await other("/ask", { question: "pay" })).body.proposals, []);

  await owner("/users", { name: "Teacher", email: "teach@example.test", role: "teacher", classes: "5-A", password: "test-password-4" });
  const teacher = client();
  await teacher("/login", { email: "teach@example.test", password: "test-password-4" });
  assert.equal((await teacher("/ask", { question: "who owes" })).status, 403);
  assert.equal((await teacher("/today")).status, 403);
  assert.deepEqual((await teacher("/streak")).body, { days: 0 }, "a teacher's streak counts only their own marking");
});

test("without a key Ask says it is not set up", async (t) => {
  const client = await start(t, null);
  const owner = client();
  await owner("/signup", { school: "No Key", name: "Owner", email: "nokey@example.test", password: "test-password-1" });
  assert.equal((await owner("/me")).body.ask, false);
  assert.equal((await owner("/ask", { question: "hello" })).status, 503);
});
