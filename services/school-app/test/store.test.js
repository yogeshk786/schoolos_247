/* The school store: items, courses, vendors and orders. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { today } from "../server/util.js";

test("a parent orders from the store, the amount goes on the fee account, and the school sees its share", async (t) => {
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
  await owner("/signup", { school: "Store School", name: "Owner", email: "owner@example.test", password: "test-password-1" });
  const login = async (role, name, classes) => {
    await owner("/users", { name, email: `${name.toLowerCase()}@example.test`, password: "test-password-2", role, classes });
    const p = person();
    await p("/login", { email: `${name.toLowerCase()}@example.test`, password: "test-password-2" });
    return p;
  };
  const family = async (name, cls, phone) => {
    const id = (await owner("/students", { name, cls, section: "A", parent: `${name}'s parent`, phone })).body.id;
    const g = (await owner(`/students/${id}`)).body.guardians[0];
    await owner(`/students/${id}/guardians/${g.id}/verify`, {});
    const code = (await owner(`/students/${id}/guardians/${g.id}/invite`, {})).body.code;
    const p = person();
    await p("/parent/activate", { phone, code, password: "test-parent-1" });
    return Object.assign(p, { child: id });
  };
  const meena = await family("Asha", "5", "9800000001");
  const sunil = await family("Ravi", "8", "9800000002");
  const office = await login("staff", "Farah");
  const teacher = await login("teacher", "Rao", "5-A");

  // The owner sets up a vendor who gives the school 20%, and three things to sell.
  assert.equal((await office("/vendors", { name: "City Books", commission: 20 })).status, 403);
  assert.equal((await owner("/vendors", { name: "City Books", commission: 120 })).status, 400);
  const vendor = (await owner("/vendors", { name: "City Books", phone: "9811111111", commission: 20 })).body.id;
  const book = (await owner("/store/products", { kind: "item", name: "Class 5 book set", price: 2000, classes: "5", vendor_id: vendor })).body.id;
  const tie = (await owner("/store/products", { kind: "item", name: "School tie", price: 150 })).body.id;
  const robotics = (await owner("/store/products", { kind: "course", name: "Robotics club", details: "Saturdays, one term", price: 1500, classes: "5, 6" })).body.id;
  assert.equal((await office("/store/products", { kind: "item", name: "Belt", price: 100 })).status, 403);
  assert.equal((await owner("/store/products", { kind: "gift", name: "Belt", price: 100 })).status, 400);
  assert.equal((await teacher("/store/products")).status, 403);
  assert.equal((await office("/store/products")).body.products.length, 3);

  // A parent sees what is for their child's class.
  assert.deepEqual((await meena(`/parent/children/${meena.child}/store`)).body.products.map((p) => p.name), ["Robotics club", "Class 5 book set", "School tie"]);
  assert.deepEqual((await sunil(`/parent/children/${sunil.child}/store`)).body.products.map((p) => p.name), ["School tie"]);
  assert.equal((await sunil(`/parent/children/${sunil.child}/orders`, { lines: [{ product_id: book, qty: 1 }] })).status, 404, "a class 5 book set is not for class 8");
  assert.equal((await meena(`/parent/children/${meena.child}/orders`, { lines: [] })).status, 400);
  assert.equal((await meena(`/parent/children/${sunil.child}/orders`, { lines: [{ product_id: tie }] })).status, 404, "not someone else's child");

  // Meena orders a book set, two ties and the robotics club: 2000 + 300 + 1500.
  const order = await meena(`/parent/children/${meena.child}/orders`, { lines: [{ product_id: book, qty: 1 }, { product_id: tie, qty: 2 }, { product_id: robotics }], note: "Size small" });
  assert.deepEqual([order.status, order.body.total], [200, 3800]);
  // It is on the fee account, due in a week, and the parent sees it under Fees.
  const account = (await owner(`/students/${meena.child}`)).body;
  assert.equal(account.balance, 3800);
  const line = account.lines.find((l) => l.title.startsWith("Store: "));
  assert.deepEqual([line.title, line.net], ["Store: Class 5 book set and 2 more", 3800]);
  assert.ok(line.due_date > today());
  assert.deepEqual((await meena(`/parent/children/${meena.child}/store`)).body.orders.map((o) => [o.status, o.total, o.lines.length]), [["placed", 3800, 3]]);

  // The office sees it, marks it ready, and hands it over. The teacher does not see the store.
  assert.equal((await teacher("/store/orders")).status, 403);
  const listed = (await office("/store/orders")).body;
  assert.deepEqual(listed.map((o) => [o.student, o.status, o.total, o.by_parent, o.lines.map((l) => `${l.qty} x ${l.name}`).join(", ")]), [["Asha", "placed", 3800, true, "1 x Class 5 book set, 1 x Robotics club, 2 x School tie"]]);
  assert.equal((await office(`/store/orders/${order.body.id}/status`, { status: "ready" })).status, 200);
  assert.equal((await office(`/store/orders/${order.body.id}/status`, { status: "lost" })).status, 400);
  // The office also takes an order at the counter; half of it is paid, then it is cancelled.
  const counter = await office("/store/orders", { student_id: sunil.child, lines: [{ product_id: tie, qty: 2 }] });
  assert.deepEqual([counter.status, counter.body.total], [200, 300]);
  assert.equal((await office(`/students/${sunil.child}/payments`, { amount: 100, mode: "Cash" })).status, 200);
  assert.equal((await office(`/store/orders/${counter.body.id}/status`, { status: "cancelled" })).status, 200);
  assert.equal((await owner(`/students/${sunil.child}`)).body.balance, 0, "the unpaid part comes off the account");
  assert.equal((await office(`/store/orders/${counter.body.id}/status`, { status: "ready" })).status, 409);
  assert.equal((await office(`/store/orders/${order.body.id}/status`, { status: "delivered" })).status, 200);

  // Who is on the robotics course, and what the store brought in: the vendor's 2000 gives the school 400.
  assert.deepEqual((await office(`/store/products/${robotics}/buyers`)).body.map((b) => [b.name, b.cls, b.qty]), [["Asha", "5", 1]]);
  assert.equal((await office("/store/summary")).status, 403);
  const sum = (await owner("/store/summary")).body;
  assert.deepEqual([sum.sold, sum.school], [3800, 2200]);
  assert.deepEqual(sum.byKind, [{ kind: "item", sold: 2300 }, { kind: "course", sold: 1500 }, { kind: "service", sold: 0 }]);
  assert.deepEqual(sum.vendors, [{ vendor: "City Books", sold: 2000, school: 400, owed: 1600 }]);

  // An item taken off sale is no longer offered; past orders keep its name and price.
  assert.equal((await owner(`/store/products/${tie}`, { kind: "item", name: "School tie", price: 150, active: false }, "PUT")).status, 200);
  assert.deepEqual((await meena(`/parent/children/${meena.child}/store`)).body.products.map((p) => p.name), ["Robotics club", "Class 5 book set"]);
  assert.equal((await meena(`/parent/children/${meena.child}/orders`, { lines: [{ product_id: tie }] })).status, 404);
  assert.equal((await owner(`/vendors/${vendor}`, { name: "City Books", commission: 25 }, "PUT")).status, 200);
  assert.equal((await owner("/store/summary")).body.school, 2200, "a changed share does not rewrite what was already sold");
});
