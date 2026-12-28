/* Expenses, budgets, and income against spending. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { today } from "../server/util.js";

test("expenses are written down, set against a budget and last month, and never deleted", async (t) => {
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
  await owner("/signup", { school: "Money School", name: "Owner", email: "owner@example.test", password: "test-password-1" });
  const login = async (role, name) => {
    await owner("/users", { name, email: `${name.toLowerCase()}@example.test`, password: "test-password-2", role, classes: "5" });
    const p = person();
    await p("/login", { email: `${name.toLowerCase()}@example.test`, password: "test-password-2" });
    return Object.assign(p, { id: (await owner("/users")).body.find((u) => u.name === name).id });
  };
  const clerk = await login("staff", "Farah");
  const teacher = await login("teacher", "Anita");
  const day = today();
  const month = day.slice(0, 7);
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 15)).toISOString().slice(0, 10);

  assert.equal((await teacher("/expenses")).status, 403, "teachers do not see the cash book");
  // The office writes down what is spent.
  assert.equal((await clerk("/expenses", { category: "Electricity", amount: 6000, paid_to: "Power company", mode: "UPI" })).status, 200);
  const wrong = await clerk("/expenses", { category: "Stationery and printing", amount: 900, note: "Chalk and registers" });
  assert.equal(wrong.status, 200);
  assert.equal((await clerk("/expenses", { category: "Electricity", amount: 0 })).status, 400);
  assert.equal((await clerk("/expenses", { category: "Electricity", amount: 50, date: "2999-01-01" })).status, 400);
  assert.equal((await clerk("/expenses", { category: "salaries", amount: 50 })).status, 400, "salaries come from payroll");
  // Last month's electricity was lower, so this month's stands out.
  assert.equal((await owner("/expenses", { category: "Electricity", amount: 4000, date: last })).status, 200);

  // Only the owner sets budgets and cancels.
  assert.equal((await clerk("/budgets", { category: "Electricity", monthly: 5000 }, "PUT")).status, 403);
  assert.equal((await owner("/budgets", { category: "Electricity", monthly: 5000 }, "PUT")).status, 200);
  assert.equal((await owner("/budgets", { category: "Rent", monthly: 20000 }, "PUT")).status, 200);
  assert.equal((await clerk(`/expenses/${wrong.body.id}/cancel`, { reason: "Entered twice" })).status, 403);
  assert.equal((await owner(`/expenses/${wrong.body.id}/cancel`, {})).status, 400, "a reason is needed");
  assert.equal((await owner(`/expenses/${wrong.body.id}/cancel`, { reason: "Entered twice" })).status, 200);
  assert.equal((await owner(`/expenses/${wrong.body.id}/cancel`, { reason: "Again" })).status, 404);

  // A salary paid this month is counted without being typed in.
  await owner(`/users/${clerk.id}/salary`, { salary: 15000 }, "PUT");
  const pay = await owner("/payroll", { month, user_id: clerk.id, deduction: 0 });
  await owner(`/payroll/${pay.body.id}/pay`, { mode: "Bank transfer" });

  const book = (await owner(`/expenses?month=${month}`)).body;
  assert.deepEqual([book.total, book.previous], [21000, 4000]);
  assert.deepEqual(book.byCategory.map((c) => [c.category, c.total, c.last, c.budget, c.over, c.up]),
    [["Salaries", 15000, 0, 0, false, false], ["Electricity", 6000, 4000, 5000, true, true], ["Rent", 0, 0, 20000, false, false]]);
  // The cancelled entry stays in the list with its reason, and is not in the totals.
  assert.deepEqual(book.list.map((e) => [e.category, e.amount, e.cancelled_reason, e.by]), [["Stationery and printing", 900, "Entered twice", "Farah"], ["Electricity", 6000, null, "Farah"]]);
  assert.equal(book.canCancel, true);
  assert.equal((await clerk("/expenses")).body.canCancel, false);
  // Taking a budget away.
  assert.equal((await owner("/budgets", { category: "Rent", monthly: 0 }, "PUT")).status, 200);
  assert.deepEqual((await owner("/expenses")).body.byCategory.map((c) => c.category), ["Salaries", "Electricity"]);

  // Income against spending: a fee received this month, less what went out.
  const student = (await owner("/students", { name: "Asha", cls: "5", parent: "Meena", phone: "9800000001" })).body.id;
  await owner(`/students/${student}/charges`, { title: "Tuition", amount: 30000, due_date: day });
  assert.equal((await owner(`/students/${student}/payments`, { amount: 30000, mode: "Cash" })).status, 200);
  assert.equal((await clerk("/money")).status, 403);
  const months = (await owner("/money")).body;
  assert.equal(months.length, 6);
  assert.deepEqual(months.at(-1), { month, income: 30000, spent: 21000, left: 9000 });
  assert.deepEqual([months.at(-2).income, months.at(-2).spent], [0, 4000]);
});
