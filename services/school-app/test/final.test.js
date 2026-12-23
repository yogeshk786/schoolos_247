import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { finalFor, readRule, yearOf } from "../server/final.js";

const rule = readRule("20,30,50,33");
const scale = [{ name: "A", min: 60 }, { name: "D", min: 33 }, { name: "E", min: 0 }];
const m = (subject, kind, score, max = 100) => ({ subject, kind, score, max });

test("20/30/50 with several unit tests averaged and 33% needed in every subject", () => {
  const marks = [m("Maths", "unit", 20, 25), m("Maths", "unit", 10, 25), m("Maths", "half", 30, 50), m("Maths", "annual", 70),
    m("Hindi", "unit", 25, 25), m("Hindi", "half", 50, 50), m("Hindi", "annual", 0)];
  const r = finalFor(marks, ["Maths", "Hindi"], rule, scale);
  // Maths: unit (80+40)/2=60, half 60, annual 70 -> 12+18+35 = 65. Hindi: 100, 100, 0 -> 50.
  assert.deepEqual(r.rows.map((x) => [x.unit, x.half, x.annual, x.final]), [[60, 60, 70, 65], [100, 100, 0, 50]]);
  assert.deepEqual([r.percent, r.grade, r.result], [57.5, "D", "Passed"]);
  // A high overall does not rescue one failed subject; exactly 33 passes, 32.9 does not.
  const all = (s, n) => ["unit", "half", "annual"].map((k) => m(s, k, n));
  assert.deepEqual(finalFor([...all("Maths", 100), ...all("Hindi", 32.9)], ["Maths", "Hindi"], rule, scale).failed, ["Hindi"]);
  assert.equal(finalFor(all("Maths", 33), ["Maths"], rule, scale).result, "Passed");
  // A part that is missing means no result at all.
  const half = finalFor([m("Maths", "unit", 20, 25), m("Maths", "half", 30, 50)], ["Maths"], rule, scale);
  assert.deepEqual([half.result, half.percent, half.rows[0].missing], ["Incomplete", null, ["Annual"]]);
  assert.deepEqual([yearOf("2027-03-31"), yearOf("2027-04-01")], [2026, 2027]);
});

test("final result uses only published exams of that class and year", async (t) => {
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
  const owner = client();
  await owner("/signup", { school: "Final School", name: "Owner", email: "f@example.test", password: "test-password-1" });
  const id = (await owner("/students", { name: "Asha", cls: "5", section: "A", parent: "P" })).body.id;
  const exam = async (name, kind, date, score, publish = true) => {
    await owner("/exams", { name, kind, date, subjects: "Maths:100", cls: "5", section: "A" });
    const made = (await owner("/exams")).body.find((e) => e.name === name);
    await owner(`/exams/${made.id}/marks`, { marks: [{ student_id: id, subject: "Maths", score }] }, "PUT");
    if (publish) await owner(`/exams/${made.id}/publish`, {});
    return made.id;
  };
  const get = async () => (await owner(`/final?cls=5&section=A&year=2026`)).body;
  await exam("Unit 1", "unit", "2026-07-01", "40");
  const halfId = await exam("Half", "", "2026-10-01", "50");
  await exam("Annual", "annual", "2027-03-01", "AB", false);
  await exam("Last year", "annual", "2026-03-01", "99");
  let r = await get();
  assert.deepEqual([r.students[0].result, r.used.map((e) => e.name), r.ignored.map((e) => e.why)], ["Incomplete", ["Unit 1"], ["no exam type chosen", "not published"]]);

  assert.equal((await owner(`/exams/${halfId}/kind`, { kind: "half" }, "PUT")).status, 200);
  const annual = (await owner("/exams")).body.find((e) => e.name === "Annual").id;
  await owner(`/exams/${annual}/publish`, {});
  r = await get();
  // 40*0.2 + 50*0.3 + 0*0.5 = 23: absent in the annual exam counts as zero.
  assert.deepEqual([r.students[0].rows[0].final, r.students[0].result, r.students[0].failed], [23, "Not passed", ["Maths"]]);

  assert.equal((await owner("/result-rule", { unit: 50, half: 50, annual: 10, pass: 33 }, "PUT")).status, 400);
  await owner("/result-rule", { unit: 50, half: 50, annual: 0, pass: 33 }, "PUT");
  assert.equal((await get()).students[0].result, "Passed");
  assert.equal((await owner("/me")).body.school.result_rule, "50,50,0,33");

  await owner("/users", { name: "Other teacher", email: "o@example.test", role: "teacher", classes: "6", password: "test-password-2" });
  const teacher = client();
  await teacher("/login", { email: "o@example.test", password: "test-password-2" });
  assert.equal((await teacher("/final?cls=5&section=A&year=2026")).status, 403);
  assert.equal((await teacher("/result-rule", { unit: 20, half: 30, annual: 50, pass: 33 }, "PUT")).status, 403);
});
