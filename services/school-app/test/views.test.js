import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

test("screens can ask for only the names, or only who owes money", async (t) => {
  const db = await openDb();
  const server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  let cookie = "";
  const call = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method: body ? "POST" : "GET", headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
    return res.json();
  };
  await call("/signup", { school: "Views", name: "Owner", email: "views@example.test", password: "test-password-1" });
  await call("/students", { name: "Owes", cls: "5", parent: "P One", phone: "5000000001" });
  await call("/students", { name: "Paid up", cls: "5", parent: "P Two", phone: "5000000002" });
  const [first] = await call("/students");
  await call(`/students/${first.id}/charges`, { title: "Books", amount: 500 });

  const names = await call("/students?view=names");
  assert.equal(names.length, 2);
  assert.deepEqual(Object.keys(names[0]).sort(), ["active", "cls", "id", "name", "section"]);
  const owing = await call("/students?view=owing");
  assert.deepEqual(owing.map((s) => [s.id, s.balance]), [[first.id, 500]]);
  assert.equal(owing[0].share_token, undefined);
});
