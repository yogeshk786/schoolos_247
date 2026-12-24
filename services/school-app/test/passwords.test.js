import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

test("staff change their own password; the owner gives a temporary one and restores removed logins", async (t) => {
  const db = await openDb();
  const server = createApp({ db, env: {} }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const client = () => {
    let cookie = "";
    return async (path, body, method = body ? "POST" : "GET") => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: res.status, body: await res.json() };
    };
  };
  const [first, second, third] = ["test-password-1", "test-password-2", "test-password-3"];
  const owner = client();
  await owner("/signup", { school: "Pw School", name: "Owner", email: "pw@example.test", password: first });
  await owner("/users", { name: "Teacher", email: "pt@example.test", role: "teacher", classes: "5", password: first });
  const teacherId = (await owner("/users")).body.find((u) => u.role === "teacher").id;
  const login = async (email, password) => { const who = client(); return [who, (await who("/login", { email, password })).status]; };

  // Changing your own: needs the current one, and signs out other devices.
  const [teacher] = await login("pt@example.test", first);
  const [otherDevice] = await login("pt@example.test", first);
  assert.equal((await teacher("/me/password", { current: "wrong-password", password: second })).status, 400);
  assert.equal((await teacher("/me/password", { current: first, password: "short" })).status, 400);
  assert.equal((await teacher("/me/password", { current: first, password: first })).status, 400);
  assert.equal((await teacher("/me/password", { current: first, password: second })).status, 200);
  assert.equal((await teacher("/me")).status, 200, "this device stays signed in");
  assert.equal((await otherDevice("/me")).status, 401);
  assert.equal((await login("pt@example.test", first))[1], 401);
  assert.equal((await login("pt@example.test", second))[1], 200);

  // The owner's reset: a temporary password, old one dead, and nothing else allowed until it is changed.
  assert.equal((await teacher(`/users/${teacherId}/reset-password`, {})).status, 403);
  assert.equal((await owner(`/users/${(await owner("/me")).body.user.id}/reset-password`, {})).status, 400);
  const temp = (await owner(`/users/${teacherId}/reset-password`, {})).body.password;
  assert.match(temp, /^[a-z2-9]{10}$/);
  assert.equal((await teacher("/me")).status, 401, "signed out everywhere");
  assert.equal((await login("pt@example.test", second))[1], 401);
  const [again] = await login("pt@example.test", temp);
  assert.equal((await again("/me")).body.user.must_change, true);
  assert.equal((await again("/students")).status, 403);
  assert.equal((await again("/me/password", { current: temp, password: third })).status, 200);
  assert.equal((await again("/me")).body.user.must_change, false);
  assert.equal((await again("/students")).status, 200);
  const stored = await db.query("SELECT password_hash FROM users WHERE id=$1", [teacherId]);
  assert.ok(!stored[0].password_hash.includes(third), "never stored in readable form");

  // Removing signs the person out; restoring lets them back in with the same password.
  await owner(`/users/${teacherId}/disable`, {});
  assert.equal((await again("/me")).status, 401);
  assert.equal((await login("pt@example.test", third))[1], 401);
  assert.equal((await owner(`/users/${teacherId}/enable`, {})).status, 200);
  assert.equal((await login("pt@example.test", third))[1], 200);

  // Another school's owner cannot reset or restore this login.
  const other = client();
  await other("/signup", { school: "Other", name: "O", email: "po@example.test", password: first });
  assert.equal((await other(`/users/${teacherId}/reset-password`, {})).status, 404);
  assert.equal((await other(`/users/${teacherId}/enable`, {})).status, 404);
});
