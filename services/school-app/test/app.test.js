import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { createSender } from "../server/whatsapp.js";
import { settle } from "../server/ledger.js";

let db, server, base, a, b;

function client() {
  let cookie = "";
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method, headers: { cookie, ...(method === "GET" ? {} : { "Content-Type": "application/json" }) },
      body: method === "GET" ? undefined : JSON.stringify(body || {}),
    });
    cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}
const signup = async (school, email) => {
  const c = client();
  assert.equal((await c("POST", "/api/signup", { school, name: "Owner", email, password: "test-password-1" })).status, 200);
  return c;
};

before(async () => {
  db = await openDb();
  server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  a = await signup("Alpha School", "a@example.test");
  b = await signup("Beta School", "b@example.test");
});
after(async () => {
  server.close();
  await db.close();
});

test("ledger settles oldest dues first and ages the rest", () => {
  const dues = [{ id: 2, amount: 100, discount: 0, due_date: "2026-03-01" }, { id: 1, amount: 100, discount: 20, due_date: "2026-01-01" }];
  const r = settle(dues, [{ amount: 90 }, { amount: 500, cancelled_reason: "bounced" }], "2026-03-11");
  assert.deepEqual([r.billed, r.paid, r.balance, r.overdue, r.daysLate, r.ageing.d30], [180, 90, 90, 90, 10, 90]);
});

let studentId, paymentId;
test("import, fee plan, billing with discount, payment and receipt", async () => {
  const imported = await a("POST", "/api/students/import", { rows: [
    { name: "Riya", cls: "5", parent: "Manish", phone: "9800000001", discount_percent: 10 },
    { name: "Dev", cls: "5", parent: "Smita", phone: "9800000002", opening_due: 500, due_date: "2026-01-01" },
  ] });
  assert.deepEqual(imported.body, { added: 2, updated: 0 });
  await a("POST", "/api/plans", { cls: "5", name: "Tuition", frequency: "quarterly", amount: 6000 });
  const [plan] = (await a("GET", "/api/plans")).body;
  const bill = { period: "Q3", due_date: "2026-01-10" };
  assert.equal((await a("POST", `/api/plans/${plan.id}/generate`, bill)).body.billed, 2);
  assert.equal((await a("POST", `/api/plans/${plan.id}/generate`, bill)).body.billed, 0);
  const riya = (await a("GET", "/api/students")).body.find((s) => s.name === "Riya");
  studentId = riya.id;
  assert.equal(riya.balance, 5400);
  assert.equal((await a("POST", `/api/students/${studentId}/payments`, { amount: 9999, mode: "UPI" })).status, 400);
  const paid = await a("POST", `/api/students/${studentId}/payments`, { amount: 400, mode: "Cash" });
  assert.equal(paid.body.receiptNo, 1001, "a refused payment must not use up a receipt number");
  assert.equal(paid.body.message.status, "ready");
  paymentId = paid.body.paymentId;
  const detail = (await a("GET", `/api/students/${studentId}`)).body;
  assert.equal(detail.balance, 5000);
  const publicView = await client()("GET", "/api/public/statement/" + detail.student.share_token);
  assert.equal(publicView.body.balance, 5000);
  assert.equal(publicView.body.student.phone, undefined);
});

test("reminders are drafted first and recorded only on approval", async () => {
  const count = async () => (await a("GET", "/api/messages")).body.filter((m) => m.kind === "reminder").length;
  assert.equal((await a("POST", "/api/messages/preview", { kind: "reminder", ids: [studentId] })).body.drafts.length, 1);
  assert.equal(await count(), 0);
  assert.equal((await a("POST", "/api/messages/approve", { kind: "reminder", ids: [studentId] })).body.queued, 1);
  assert.equal(await count(), 1);
});

test("one school cannot see or change another's records", async () => {
  assert.equal((await b("GET", "/api/students")).body.length, 0);
  assert.equal((await b("GET", `/api/students/${studentId}`)).status, 404);
  assert.equal((await b("PUT", `/api/students/${studentId}`, { name: "x", cls: "1", parent: "y" })).status, 404);
  assert.equal((await b("POST", `/api/students/${studentId}/payments`, { amount: 1, mode: "Cash" })).status, 404);
  assert.equal((await b("POST", `/api/payments/${paymentId}/cancel`, { reason: "x" })).status, 404);
  assert.equal((await b("POST", "/api/attendance", { records: { [studentId]: false } })).status, 404);
  assert.equal((await b("POST", "/api/messages/preview", { kind: "reminder", ids: [studentId] })).body.drafts.length, 0);
});

test("staff can take money but cannot send messages or change fees", async () => {
  await a("POST", "/api/users", { name: "Desk", email: "desk@example.test", password: "test-password-2" });
  const desk = client();
  assert.equal((await desk("POST", "/api/login", { email: "desk@example.test", password: "test-password-2" })).status, 200);
  assert.equal((await desk("POST", `/api/students/${studentId}/payments`, { amount: 100, mode: "UPI" })).status, 200);
  assert.equal((await desk("POST", "/api/messages/approve", { kind: "reminder", ids: [studentId] })).status, 403);
  assert.equal((await desk("POST", "/api/plans", { cls: "5", name: "X", frequency: "annual", amount: 1 })).status, 403);
  assert.equal((await desk("POST", `/api/payments/${paymentId}/cancel`, { reason: "x" })).status, 403);
});

test("cancelling a payment restores the balance", async () => {
  await a("POST", `/api/payments/${paymentId}/cancel`, { reason: "Entered twice" });
  assert.equal((await a("GET", `/api/students/${studentId}`)).body.balance, 5300);
});

test("public enquiry form, then follow-up and admission", async () => {
  const { school } = (await a("GET", "/api/me")).body;
  const parent = client();
  assert.equal((await parent("POST", `/api/public/enquiry/${school.slug}`, { child: "Zara", cls: "1", parent: "Farhan", phone: "9800000003" })).status, 200);
  const [lead] = (await a("GET", "/api/leads")).body;
  assert.equal(lead.source, "Website form");
  assert.equal((await b("PUT", `/api/leads/${lead.id}`, { status: "contacted" })).status, 404);
  assert.equal((await a("PUT", `/api/leads/${lead.id}`, { status: "admitted" })).status, 200);
  assert.equal((await a("PUT", `/api/leads/${lead.id}`, { status: "admitted" })).status, 409);
  assert.equal((await a("GET", "/api/students")).body.length, 3);
});

test("signed-out and form-encoded requests are refused; bad imports change nothing", async () => {
  assert.equal((await client()("GET", "/api/students")).status, 401);
  assert.equal((await fetch(base + "/api/logout", { method: "POST" })).status, 415);
  assert.equal((await a("POST", "/api/students/import", { rows: [{ name: "Ok", cls: "1", parent: "P" }, { name: "", cls: "1", parent: "P" }] })).status, 400);
  assert.equal((await a("GET", "/api/students")).body.length, 3);
});

test("production sign-up stays closed without a code", async () => {
  const closed = createApp({ db, env: { NODE_ENV: "production" } }).listen(0, "127.0.0.1");
  await new Promise((r) => closed.once("listening", r));
  const res = await fetch(`http://127.0.0.1:${closed.address().port}/api/signup`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  closed.close();
  assert.equal(res.status, 403);
});

test("Cloud API sender posts an approved template", async () => {
  let sent;
  const sender = createSender({ WHATSAPP_TOKEN: "t", WHATSAPP_PHONE_ID: "1", WHATSAPP_TEMPLATE_REMINDER: "fee_due" },
    async (url, options) => { sent = { url, body: JSON.parse(options.body) }; return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.1" }] }) }; });
  // The sender now hands back WhatsApp's id, which delivery reports are matched on.
  assert.deepEqual(await sender.send({ phone: "919800000001", body: "a\nb", kind: "reminder" }), { id: "wamid.1" });
  assert.equal(sent.body.template.name, "fee_due");
  assert.equal(sent.body.template.components[0].parameters[0].text, "a b");
  await assert.rejects(sender.send({ phone: "1", body: "x", kind: "absent" }), /template/);
});
