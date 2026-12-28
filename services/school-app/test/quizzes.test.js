/* Online tests. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

test("a teacher sets a test, a student takes it once from the parent app, and it marks itself", async (t) => {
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
  await owner("/signup", { school: "Quiz School", name: "Owner", email: "owner@example.test", password: "test-password-1" });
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
  const asha = await family("Asha", "5", "9800000001");
  const ravi = await family("Ravi", "5", "9800000002");
  const kabir = await family("Kabir", "6", "9800000003");
  const rao = await login("teacher", "Rao", "5-A");
  const das = await login("teacher", "Das", "6-A");
  const office = await login("staff", "Farah");

  const questions = [
    { question: "What is one half of 8?", options: ["2", "4", "6", "16"], answer: 1, marks: 2 },
    { question: "Which is the largest?", options: ["0.5", "0.25", "0.75"], answer: 2 },
    { question: "3 quarters make…", options: ["a half", "a whole", "neither"], answer: 2, marks: 1 },
  ];
  const paper = { cls: "5", section: "A", subject: "Maths", title: "Fractions quiz", minutes: 10, questions };
  assert.equal((await office("/quizzes", paper)).status, 403, "the office does not set tests");
  assert.equal((await das("/quizzes", paper)).status, 403, "nor a teacher of another class");
  assert.equal((await rao("/quizzes", { ...paper, questions: [] })).status, 400);
  assert.equal((await rao("/quizzes", { ...paper, questions: [{ question: "Q", options: ["only one"], answer: 0 }] })).status, 400);
  assert.equal((await rao("/quizzes", { ...paper, questions: [{ question: "Q", options: ["a", "b"], answer: 5 }] })).status, 400);
  const made = await rao("/quizzes", paper);
  assert.equal(made.status, 200);
  const id = made.body.id;

  // A draft is not shown to students. It can still be changed.
  assert.deepEqual((await asha(`/parent/children/${asha.child}/quizzes`)).body, []);
  assert.equal((await asha(`/parent/children/${asha.child}/quizzes/${id}/start`, {})).status, 404);
  assert.equal((await rao(`/quizzes/${id}`, { ...paper, title: "Fractions test" }, "PUT")).status, 200);
  assert.equal((await rao(`/quizzes/${id}/publish`, {})).status, 200);
  assert.equal((await rao(`/quizzes/${id}`, paper, "PUT")).status, 409, "once given to the class it cannot be changed");
  assert.equal((await rao(`/quizzes/${id}/delete`, {})).status, 409);
  assert.deepEqual((await rao("/quizzes")).body.map((z) => [z.title, z.state, z.questions, z.total, z.done]), [["Fractions test", "open", 3, 4, 0]]);
  assert.deepEqual((await das("/quizzes")).body, [], "another class's teacher does not see it");

  // The student's side: the class's test is listed; another class does not get it.
  assert.deepEqual((await asha(`/parent/children/${asha.child}/quizzes`)).body.map((z) => [z.title, z.questions, z.total, z.status, z.score]), [["Fractions test", 3, 4, "new", null]]);
  assert.deepEqual((await kabir(`/parent/children/${kabir.child}/quizzes`)).body, []);
  assert.equal((await kabir(`/parent/children/${kabir.child}/quizzes/${id}/start`, {})).status, 404);
  assert.equal((await kabir(`/parent/children/${asha.child}/quizzes`)).status, 404, "nor someone else's child");

  // Starting gives the questions without the answers, and the clock.
  assert.equal((await asha(`/parent/children/${asha.child}/quizzes/${id}/submit`, { answers: [1, 2, 2] })).status, 409, "not before starting");
  const sheet = (await asha(`/parent/children/${asha.child}/quizzes/${id}/start`, {})).body;
  assert.equal(sheet.questions.length, 3);
  assert.equal(JSON.stringify(sheet).includes('"answer"'), false, "the answers are not sent");
  assert.ok(sheet.seconds_left > 590 && sheet.seconds_left <= 600);
  assert.equal((await asha(`/parent/children/${asha.child}/quizzes`)).body[0].status, "started");
  // Starting again carries on the same attempt; it does not reset the clock.
  assert.ok((await asha(`/parent/children/${asha.child}/quizzes/${id}/start`, {})).body.seconds_left <= sheet.seconds_left);

  // Asha gets the first two right and leaves the third: 3 of 4. Ravi gets everything right.
  const done = (await asha(`/parent/children/${asha.child}/quizzes/${id}/submit`, { answers: [1, 2, null] })).body;
  assert.deepEqual([done.score, done.total, done.late], [3, 4, false]);
  assert.deepEqual(done.review.map((r) => [r.yours, r.correct]), [[1, 1], [2, 2], [null, 2]]);
  assert.equal((await asha(`/parent/children/${asha.child}/quizzes/${id}/submit`, { answers: [1, 2, 2] })).status, 409, "only once");
  assert.equal((await asha(`/parent/children/${asha.child}/quizzes/${id}/start`, {})).status, 409);
  await ravi(`/parent/children/${ravi.child}/quizzes/${id}/start`, {});
  assert.equal((await ravi(`/parent/children/${ravi.child}/quizzes/${id}/submit`, { answers: [1, 2, 2, 7, "x"] })).body.score, 4);
  assert.deepEqual((await asha(`/parent/children/${asha.child}/quizzes`)).body.map((z) => [z.status, z.score]), [["done", 3]]);
  assert.equal((await asha(`/parent/children/${asha.child}/quizzes/${id}/result`)).body.score, 3);

  // The teacher sees who did how, and how each question went.
  const results = (await rao(`/quizzes/${id}`)).body;
  assert.deepEqual(results.results.map((r) => [r.name, r.score, r.percent, r.late]), [["Ravi", 4, 100, false], ["Asha", 3, 75, false]]);
  assert.deepEqual(results.questions.map((q) => q.right), [100, 100, 50]);
  assert.deepEqual(results.waiting, []);
  assert.deepEqual((await owner("/quizzes")).body.map((z) => [z.done, z.average]), [[2, 87.5]]);

  // A test handed in long after its time is still marked, and flagged as late.
  const quick = (await rao("/quizzes", { ...paper, title: "Quick", minutes: 1 })).body.id;
  await rao(`/quizzes/${quick}/publish`, {});
  await asha(`/parent/children/${asha.child}/quizzes/${quick}/start`, {});
  await db.query("UPDATE school_app.quiz_attempts SET started_at = now() - interval '10 minutes' WHERE quiz_id=$1", [quick]);
  assert.equal((await asha(`/parent/children/${asha.child}/quizzes/${quick}/submit`, { answers: [1, 2, 2] })).body.late, true);

  // Closed: nobody new can start. A finished attempt can still be looked at.
  assert.equal((await rao(`/quizzes/${quick}/close`, {})).status, 200);
  assert.equal((await ravi(`/parent/children/${ravi.child}/quizzes/${quick}/start`, {})).status, 409);
  assert.deepEqual((await ravi(`/parent/children/${ravi.child}/quizzes`)).body.map((z) => z.title), ["Fractions test"]);
  assert.equal((await asha(`/parent/children/${asha.child}/quizzes/${quick}/result`)).status, 200);
  // A draft can be removed.
  const draft = (await rao("/quizzes", { ...paper, title: "Draft" })).body.id;
  assert.equal((await rao(`/quizzes/${draft}/delete`, {})).status, 200);
});
