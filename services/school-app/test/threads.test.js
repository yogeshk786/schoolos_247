/* Messages between parents and the school. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

test("a parent writes about their child, the right people answer, and nobody else can read it", async (t) => {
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
  await owner("/signup", { school: "Talk School", name: "Owner", email: "owner@example.test", password: "test-password-1" });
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
  const sunil = await family("Ravi", "6", "9800000002");
  const rao = await login("teacher", "Rao", "5-A");
  const das = await login("teacher", "Das", "6-A");
  const office = await login("staff", "Farah");

  // Meena writes about Asha. She cannot write about someone else's child.
  const started = await meena("/parent/threads", { student_id: meena.child, subject: "Homework doubt", body: "Asha could not do exercise 7.2. Can she get help?" });
  assert.equal(started.status, 200);
  assert.equal((await meena("/parent/threads", { student_id: sunil.child, subject: "Hello", body: "Hi" })).status, 404);
  assert.equal((await meena("/parent/threads", { student_id: meena.child, subject: "", body: "Hi" })).status, 400);

  // Her class teacher, the office and the owner see it waiting. The other class's teacher does not see it at all.
  const forRao = (await rao("/threads")).body;
  assert.deepEqual(forRao.map((x) => [x.student, x.parent, x.subject, x.waiting, x.unread]), [["Asha", "Asha's parent", "Homework doubt", true, 1]]);
  assert.equal(JSON.stringify(forRao).includes("9800000001"), false, "no phone number reaches the teacher");
  assert.deepEqual((await das("/threads")).body, []);
  assert.equal((await das(`/threads/${started.body.id}`)).status, 404);
  assert.equal((await das(`/threads/${started.body.id}/messages`, { body: "Not mine" })).status, 404);
  assert.equal((await office("/threads")).body.length, 1);
  assert.equal((await rao("/threads/waiting")).body.count, 1);
  assert.equal((await das("/threads/waiting")).body.count, 0);
  assert.equal((await owner("/today")).body.threads, 1);

  // The teacher opens it (which marks it seen) and answers. Now nothing is waiting.
  const opened = (await rao(`/threads/${started.body.id}`)).body;
  assert.deepEqual(opened.messages.map((m) => [m.from_parent, m.body]), [[true, "Asha could not do exercise 7.2. Can she get help?"]]);
  assert.equal((await rao(`/threads/${started.body.id}/messages`, { body: "Yes. Send her to me in the lunch break tomorrow." })).status, 200);
  assert.equal((await rao(`/threads/${started.body.id}/messages`, { body: "" })).status, 400);
  assert.equal((await rao("/threads/waiting")).body.count, 0);
  assert.deepEqual((await rao("/threads")).body.map((x) => [x.waiting, x.unread]), [[false, 0]]);

  // The parent sees one unread reply, signed with the teacher's name and role, and no one else's conversations.
  assert.deepEqual((await meena("/parent/threads")).body.map((x) => [x.subject, x.student, x.unread]), [["Homework doubt", "Asha", 1]]);
  assert.deepEqual((await sunil("/parent/threads")).body, []);
  assert.equal((await sunil(`/parent/threads/${started.body.id}`)).status, 404);
  const seen = (await meena(`/parent/threads/${started.body.id}`)).body;
  assert.deepEqual(seen.messages.map((m) => [m.from_parent, m.by]), [[true, ""], [false, "Rao (Teacher)"]]);
  assert.equal((await meena("/parent/threads")).body[0].unread, 0, "opening it marks it read");
  assert.equal((await meena(`/parent/threads/${started.body.id}/messages`, { body: "Thank you." })).status, 200);
  assert.equal((await rao("/threads/waiting")).body.count, 1);

  // Closed: the parent cannot add to it, and it no longer counts as waiting. It can be opened again.
  assert.equal((await rao(`/threads/${started.body.id}/close`, {})).status, 200);
  assert.equal((await meena(`/parent/threads/${started.body.id}/messages`, { body: "One more thing" })).status, 409);
  assert.equal((await rao("/threads/waiting")).body.count, 0);
  assert.equal((await rao(`/threads/${started.body.id}/close`, { closed: false })).status, 200);
  assert.equal((await meena(`/parent/threads/${started.body.id}/messages`, { body: "One more thing" })).status, 200);

  // The school can write first, to a parent who uses the app; a teacher only about a child they teach.
  const first = await das("/threads", { student_id: sunil.child, subject: "Well done", body: "Ravi topped the class test." });
  assert.equal(first.status, 200);
  assert.equal((await das("/threads", { student_id: meena.child, subject: "Hello", body: "Hi" })).status, 404);
  assert.deepEqual((await sunil("/parent/threads")).body.map((x) => [x.subject, x.unread]), [["Well done", 1]]);
  const lone = (await owner("/students", { name: "Kabir", cls: "6", section: "A", parent: "Imran", phone: "9800000009" })).body.id;
  assert.equal((await owner("/threads", { student_id: lone, subject: "Fees", body: "Please call the office." })).status, 400, "that parent has no login");
});
