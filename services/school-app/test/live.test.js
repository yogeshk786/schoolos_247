/* Live updates: a school's counters move when something changes, and only then. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

async function start(t, env = {}) {
  const db = await openDb();
  const server = createApp({ db, env: { PLATFORM_ADMINS: "team@example.test", ...env } }).listen(0, "127.0.0.1");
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
  await owner("/signup", { school: "Live School", name: "Owner", email: "owner@example.test", password: "test-password-1" });
  const v = async (who = owner, path = "/live") => (await who(path)).body.v;
  return { db, owner, person, v };
}

test("a change moves the school's counter, and looking at things does not", async (t) => {
  const s = await start(t, { LIVE_SECONDS: "7", VERCEL_GIT_COMMIT_SHA: "abc123" });
  const first = await s.owner("/live");
  assert.deepEqual(first.body, { v: 0, every: 7, build: "abc123" });
  assert.equal((await s.person()("/live")).status, 401, "signed out gets nothing");

  const made = await s.owner("/students", { name: "Asha", cls: "5", section: "A", parent: "Meena", phone: "9800000001" });
  assert.equal(made.status, 200);
  assert.equal(await s.v(), 1, "adding a student counts once");

  // Reading every main page changes nothing, however often it is done.
  for (const path of ["/me", "/students", "/students?view=names", `/students/${made.body.id}`, "/dashboard", "/structure", "/users", "/notices", "/homework", "/leave", "/exams", "/plans", "/routes", "/leads", "/messages", "/audit", "/automations", "/attendance?view=full&date=2026-12-01", "/live"]) {
    assert.equal((await s.owner(path)).status, 200, path);
  }
  assert.equal(await s.v(), 1, "reading does not count as a change");

  // The home screen may run the day's automations the first time it is opened. After that, opening it again changes nothing.
  await s.owner("/today");
  const settled = await s.v();
  await s.owner("/today");
  await s.owner("/today");
  assert.equal(await s.v(), settled, "opening Home again and again changes nothing");

  // A refused change is not a change.
  assert.equal((await s.owner("/students", { name: "", cls: "5" })).status, 400);
  assert.equal(await s.v(), settled);
});

test("parents are told only about what they can see, and a parent's own request is news for the school", async (t) => {
  const s = await start(t);
  const student = (await s.owner("/students", { name: "Asha", cls: "5", section: "A", parent: "Meena", phone: "9800000001" })).body.id;
  const account = (await s.owner(`/students/${student}`)).body;
  const guardian = account.guardians[0].id;
  await s.owner(`/students/${student}/guardians/${guardian}/verify`, {});
  const invite = (await s.owner(`/students/${student}/guardians/${guardian}/invite`, {})).body;
  const parent = s.person();
  assert.equal((await parent("/parent/activate", { phone: "9800000001", code: invite.code, password: "test-parent-1" })).status, 200);
  const forParent = async () => (await parent("/parent/live")).body.v;
  const before = { school: await s.v(), parent: await forParent() };

  // A notice is something parents see.
  assert.equal((await s.owner("/notices", { title: "Holiday", body: "School is closed on Friday." })).status, 200);
  assert.equal(await s.v(), before.school + 1);
  assert.equal(await forParent(), before.parent + 1);

  // A new staff login is not.
  assert.equal((await s.owner("/users", { name: "Teacher", email: "teacher@example.test", password: "test-password-2", role: "teacher", classes: "5-A" })).status, 200);
  assert.equal(await s.v(), before.school + 2);
  assert.equal(await forParent(), before.parent + 1, "parents' screens are left alone");

  // A parent asks for leave: the school's screens look again, other parents' screens do not.
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  assert.equal((await parent(`/parent/children/${student}/leave`, { from_date: day, to_date: day, reason: "Family function" })).status, 200);
  // Opening the alerts tab marks them as read. Nobody else sees that, so nobody else looks again.
  const quiet = await s.v();
  assert.equal((await parent("/parent/notifications/read", {})).status, 200);
  assert.equal(await s.v(), quiet);
  assert.equal(await s.v(), before.school + 3);
  assert.equal(await forParent(), before.parent + 1);

  // A teacher may ask too, and sees the same counter as the office.
  const teacher = s.person();
  assert.equal((await teacher("/login", { email: "teacher@example.test", password: "test-password-2" })).status, 200);
  assert.equal(await s.v(teacher), before.school + 3);
  // Saving attendance is seen by everyone.
  assert.equal((await teacher("/attendance", { records: { [student]: "present" } })).status, 200);
  assert.ok(await s.v() > before.school + 3);
  assert.ok(await forParent() > before.parent + 1);
});

test("an enquiry from the website reaches the office, and School247's team sees every school move", async (t) => {
  const s = await start(t);
  const slug = (await s.owner("/me")).body.school.slug;
  const before = await s.v();
  const visitor = s.person();
  assert.equal((await visitor(`/public/enquiry/${slug}`, { child: "Ravi", cls: "3", parent: "Sunil", phone: "9800000002" })).status, 200);
  assert.equal(await s.v(), before + 1);
  // The same form sent twice makes one enquiry, so it counts once.
  await visitor(`/public/enquiry/${slug}`, { child: "Ravi", cls: "3", parent: "Sunil", phone: "9800000002" });
  assert.equal(await s.v(), before + 1);

  const team = s.person();
  await team("/signup", { school: "School247 HQ", name: "Team", email: "team@example.test", password: "test-password-3" });
  const all = await s.v(team);
  await s.owner("/students", { name: "Neha", cls: "4", parent: "Kavita", phone: "9800000003" });
  assert.equal(await s.v(team), all + 1, "the team's counter follows every school");
});
