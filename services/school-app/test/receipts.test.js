import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

test("a cancelled payment's unsent receipt leaves the message list", async (t) => {
  const db = await openDb();
  const server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  let cookie = "";
  const call = async (path, body, method = body ? "POST" : "GET") => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
    return res.json();
  };
  for (const [i, lang] of ["en", "hi"].entries()) {
    await call("/signup", { school: `School ${lang}`, name: "Owner", email: `${lang}@example.test`, password: "test-password-1" });
    await call("/school", { name: `School ${lang}`, lang }, "PUT");
    const { id } = await call("/students", { name: "Child", cls: "5", parent: "Parent", phone: `500000000${i}` });
    await call(`/students/${id}/charges`, { title: "Books", amount: 500 });
    const first = await call(`/students/${id}/payments`, { amount: 100, mode: "Cash" });
    const second = await call(`/students/${id}/payments`, { amount: 100, mode: "Cash" });
    assert.equal((await call("/messages")).length, 2);
    await call(`/payments/${first.paymentId}/cancel`, { reason: "mistake" });
    assert.deepEqual((await call("/messages")).map((m) => m.id), [second.message.id], lang);
  }
});
