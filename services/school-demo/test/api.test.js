import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { createApp } from "../src/server.js";

async function start(t, password = "") {
  const server = createApp({ db: openDb(":memory:"), password });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  return async (method, path, body, headers = { "Content-Type": "application/json" }) => {
    const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
    const type = res.headers.get("content-type") || "";
    return { status: res.status, body: type.includes("json") ? await res.json() : await res.text() };
  };
}

test("serves the frontend and sample state", async (t) => {
  const call = await start(t);
  assert.equal((await call("GET", "/")).status, 200);
  const { body } = await call("GET", "/api/state");
  assert.equal(body.students.length, 12);
  assert.equal(body.leads.length, 4);
});

test("records a payment, issues a receipt and logs the message", async (t) => {
  const call = await start(t);
  const paid = await call("POST", "/api/students/2/payments", { amount: 9000, mode: "UPI" });
  assert.equal(paid.status, 200);
  const { body } = await call("GET", "/api/state");
  assert.equal(body.students[1].balance, 0);
  assert.equal(body.messages.length, 1);
  assert.equal((await call("POST", "/api/students/2/payments", { amount: 1, mode: "UPI" })).status, 400);
});

test("previewing sends nothing; approving does", async (t) => {
  const call = await start(t);
  const preview = await call("POST", "/api/messages/preview", { type: "reminder", ids: [2, 3] });
  assert.equal(preview.body.drafts.length, 2);
  assert.equal((await call("GET", "/api/state")).body.messages.length, 0);
  assert.equal((await call("POST", "/api/messages", { type: "reminder", ids: [2, 3] })).body.sent, 2);
});

test("attendance, then absence messages", async (t) => {
  const call = await start(t);
  const saved = await call("POST", "/api/attendance", { cls: "5", records: { 1: false, 2: true, 3: true, 4: true } });
  assert.deepEqual(saved.body.absent, [1]);
  assert.equal((await call("POST", "/api/messages", { type: "absent", ids: [1, 2] })).body.sent, 1);
});

test("admitting an enquiry creates a student once", async (t) => {
  const call = await start(t);
  assert.equal((await call("POST", "/api/leads/4/advance", {})).body.admitted, true);
  assert.equal((await call("POST", "/api/leads/4/advance", {})).status, 409);
  assert.equal((await call("GET", "/api/state")).body.students.length, 13);
});

test("import is all or nothing, and reset restores samples", async (t) => {
  const call = await start(t);
  const bad = await call("POST", "/api/students/import", { rows: "A,5,B,9,1000\nC,5,D,9,abc" });
  assert.equal(bad.status, 400);
  assert.equal((await call("GET", "/api/state")).body.students.length, 12);
  const good = await call("POST", "/api/students/import", { rows: "Riya,Class 5,Manish,9,18000,6000,2026-12-01" });
  assert.equal(good.body.imported, 1);
  await call("POST", "/api/reset", {});
  assert.equal((await call("GET", "/api/state")).body.students.length, 12);
});

test("password protects pages and API but not the health check", async (t) => {
  const call = await start(t, "test-only-password");
  assert.equal((await call("GET", "/health")).status, 200);
  assert.equal((await call("GET", "/api/state")).status, 401);
  const headers = { Authorization: "Basic " + Buffer.from("demo:test-only-password").toString("base64") };
  assert.equal((await call("GET", "/api/state", undefined, headers)).status, 200);
});

test("rejects form posts and bad input", async (t) => {
  const call = await start(t);
  assert.equal((await call("POST", "/api/reset", {}, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await call("POST", "/api/leads", { child: "" })).status, 400);
  assert.equal((await call("POST", "/api/messages", { type: "reminder", ids: "1" })).status, 400);
});
