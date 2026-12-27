import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

/* School247's own console: one team login that sees every school, can pause one, help an owner back in, and look inside without changing anything. */
const ENV = { PLATFORM_ADMINS: "team@example.test", CRON_SECRET: "test-cron-secret", SLOW_REQUEST_MS: "0", SEND_HOURS: "00:00-24:00" };

async function start(t, env = ENV) {
  const db = await openDb();
  const server = createApp({ db, env }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const client = () => {
    let cookie = "";
    return async (path, body, method = body ? "POST" : "GET") => {
      const res = await fetch(base + path, { method, headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: res.status, body: await res.json() };
    };
  };
  const school = async (name, email) => {
    const who = client();
    await who("/signup", { school: name, name: `${name} owner`, email, password: "test-password-1" });
    return who;
  };
  return { db, base, client, school };
}

test("the team sees every school, and a school owner sees none of it", async (t) => {
  const s = await start(t);
  const team = await s.school("Team School", "team@example.test");
  const owner = await s.school("Green Valley", "owner@example.test");
  await owner("/students", { name: "Asha", cls: "5", parent: "Asha parent", phone: "9800000001" });
  await owner("/students", { name: "Ravi", cls: "5", parent: "Ravi parent", phone: "9800000002" });

  assert.deepEqual([(await team("/me")).body.can.platform, (await owner("/me")).body.can.platform], [true, false]);
  for (const [path, body] of [["/platform/schools"], ["/platform/problems"], ["/platform/events"], ["/platform/schools/1/pause", { reason: "x" }], ["/platform/schools/1/resume", {}],
    ["/platform/schools/1/owner-password", {}], ["/platform/schools/1/support", {}], ["/platform/support/exit", {}]]) {
    assert.equal((await owner(path, body)).status, 403, path);
  }
  assert.equal((await s.client()("/platform/schools")).status, 401);

  const page = (await team("/platform/schools")).body;
  const green = page.schools.find((x) => x.name === "Green Valley");
  assert.deepEqual([page.totals.schools, page.totals.students, page.totals.staff, page.totals.paused, page.totals.active], [2, 2, 2, 0, 2]);
  assert.deepEqual([green.owner, green.ownerEmail, green.students, green.staff, green.paused, green.active], ["Green Valley owner", "owner@example.test", 2, 1, false, true]);
  // Speed: every request is counted against the school that made it.
  assert.ok(green.requests >= 4 && green.speed >= 0, JSON.stringify(green));
  assert.ok(page.totals.requests >= green.requests);
  assert.deepEqual([page.system.timer.on, page.system.timer.ran, page.system.keys, page.system.signup], [true, null, false, "open"]);
  assert.ok(page.system.database >= 0);

  // Once the timer has run, the console says when, so nobody has to read the host's logs.
  assert.equal((await fetch(s.base + "/cron/automations", { headers: { authorization: "Bearer test-cron-secret" } })).status, 200);
  const ran = (await team("/platform/schools")).body.system.timer.ran;
  assert.ok(ran.at && ran.schools === 0, JSON.stringify(ran));
});

test("a paused school cannot sign in and nothing runs for it, until it is resumed", async (t) => {
  const s = await start(t);
  const team = await s.school("Team School", "team@example.test");
  const owner = await s.school("Green Valley", "owner@example.test");
  const kid = (await owner("/students", { name: "Asha", cls: "5", parent: "Asha parent", phone: "9800000001" })).body.id;
  const g = (await owner(`/students/${kid}`)).body.guardians[0];
  await owner(`/students/${kid}/guardians/${g.id}/verify`, {});
  const code = (await owner(`/students/${kid}/guardians/${g.id}/invite`, {})).body.code;
  const parent = s.client();
  assert.equal((await parent("/parent/activate", { phone: "9800000001", code, password: "test-parent-1" })).status, 200);
  await owner("/automations/absent", { enabled: true }, "PUT");
  const slug = (await owner("/me")).body.school.slug;
  const id = (await team("/platform/schools")).body.schools.find((x) => x.name === "Green Valley").id;
  const mine = (await team("/platform/schools")).body.schools.find((x) => x.name === "Team School").id;

  assert.equal((await team(`/platform/schools/${id}/pause`, {})).status, 400, "a reason is needed");
  assert.equal((await team(`/platform/schools/${mine}/pause`, { reason: "oops" })).status, 400, "not your own school");
  assert.equal((await team("/platform/schools/999/pause", { reason: "x" })).status, 404);
  assert.equal((await team(`/platform/schools/${id}/pause`, { reason: "Subscription not renewed" })).status, 200);

  const paused = /paused/;
  // Everyone at the school is out at once: staff already signed in, staff signing in, parents, and the public enquiry form.
  const out = await owner("/students");
  assert.deepEqual([out.status, paused.test(out.body.error)], [401, true]);
  const again = await s.client()("/login", { email: "owner@example.test", password: "test-password-1" });
  assert.deepEqual([again.status, paused.test(again.body.error)], [403, true]);
  assert.equal((await parent("/parent/me")).status, 401);
  const back = await s.client()("/parent/login", { phone: "9800000001", password: "test-parent-1" });
  assert.deepEqual([back.status, paused.test(back.body.error)], [403, true]);
  assert.equal((await s.client()(`/public/enquiry/${slug}`)).status, 404);
  // The timer skips it.
  const cron = await (await fetch(s.base + "/cron/automations", { headers: { authorization: "Bearer test-cron-secret" } })).json();
  assert.equal(cron.schools, 0);
  const row = (await team("/platform/schools")).body.schools.find((x) => x.id === id);
  assert.deepEqual([row.paused, row.pausedReason], [true, "Subscription not renewed"]);

  // Resumed: the same sign-ins work again, and nothing was lost.
  assert.equal((await team(`/platform/schools/${id}/resume`, {})).status, 200);
  assert.deepEqual([(await owner("/students")).body.length, (await parent("/parent/me")).status], [1, 200]);
  assert.equal((await (await fetch(s.base + "/cron/automations", { headers: { authorization: "Bearer test-cron-secret" } })).json()).schools, 1);
  // The school can read what was done, and by whom, in its own Activity.
  const log = (await owner("/audit")).body.filter((a) => a.action.startsWith("support."));
  assert.deepEqual(log.map((a) => [a.action, a.who]), [["support.resumed", "School247 support"], ["support.paused", "School247 support"]]);
  assert.deepEqual((await team("/platform/events")).body.map((e) => [e.action, e.school, e.detail]), [["support.resumed", "Green Valley", ""], ["support.paused", "Green Valley", "Subscription not renewed"]]);
});

test("an owner who is locked out is given a temporary password", async (t) => {
  const s = await start(t);
  const team = await s.school("Team School", "team@example.test");
  const owner = await s.school("Green Valley", "owner@example.test");
  const schools = (await team("/platform/schools")).body.schools;
  const id = schools.find((x) => x.name === "Green Valley").id;
  assert.equal((await team(`/platform/schools/${schools.find((x) => x.name === "Team School").id}/owner-password`, {})).status, 400, "not your own login");

  const given = (await team(`/platform/schools/${id}/owner-password`, {})).body;
  assert.deepEqual([given.name, given.email, given.password.length], ["Green Valley owner", "owner@example.test", 10]);
  assert.equal((await owner("/students")).status, 401, "signed out everywhere");
  assert.equal((await s.client()("/login", { email: "owner@example.test", password: "test-password-1" })).status, 401, "the old password is gone");
  const fresh = s.client();
  assert.equal((await fresh("/login", { email: "owner@example.test", password: given.password })).status, 200);
  assert.deepEqual([(await fresh("/me")).body.user.must_change, (await fresh("/students")).status], [true, 403]);
  assert.equal((await fresh("/me/password", { current: given.password, password: "their-own-password-9" })).status, 200);
  assert.equal((await fresh("/students")).status, 200);
  assert.deepEqual((await fresh("/audit")).body.filter((a) => a.action.startsWith("support.")).map((a) => [a.action, a.who]), [["support.owner_password", "School247 support"]]);
  // The password itself is written nowhere.
  const kept = JSON.stringify([(await team("/platform/events")).body, (await fresh("/audit")).body]);
  assert.equal(kept.includes(given.password), false);
});

test("support view shows a school as its owner sees it, and changes nothing", async (t) => {
  const s = await start(t);
  const team = await s.school("Team School", "team@example.test");
  const owner = await s.school("Green Valley", "owner@example.test");
  await owner("/students", { name: "Asha", cls: "5", parent: "Asha parent", phone: "9800000001" });
  await team("/students", { name: "Own child", cls: "1", parent: "Own parent", phone: "9800000009" });
  const schools = (await team("/platform/schools")).body.schools;
  const id = schools.find((x) => x.name === "Green Valley").id;
  assert.equal((await team(`/platform/schools/${schools.find((x) => x.name === "Team School").id}/support`, {})).status, 400);

  assert.equal((await team(`/platform/schools/${id}/support`, {})).status, 200);
  const me = (await team("/me")).body;
  assert.deepEqual([me.support, me.school.name, me.user.role, me.user.email, me.can.platform, me.can.setup], [true, "Green Valley", "owner", "team@example.test", false, true]);
  assert.deepEqual((await team("/students")).body.map((x) => x.name), ["Asha"]);
  assert.equal((await team("/today")).status, 200);
  // Nothing can be changed, and the console is shut while looking inside a school.
  for (const [path, body, method] of [["/students", { name: "Sneaky", cls: "5", parent: "P", phone: "9800000003" }], ["/school", { name: "Renamed", lang: "en" }, "PUT"],
    ["/automations/absent", { enabled: true }, "PUT"], ["/me/password", { current: "test-password-1", password: "another-password-1" }], [`/platform/schools/${id}/pause`, { reason: "x" }]]) {
    const r = await team(path, body, method);
    assert.deepEqual([r.status, /support view/.test(r.body.error)], [403, true], path);
  }
  assert.equal((await team("/platform/schools")).status, 403);
  assert.deepEqual((await owner("/students")).body.map((x) => x.name), ["Asha"]);

  // Leaving puts the team back in its own school.
  assert.equal((await team("/platform/support/exit", {})).status, 200);
  const home = (await team("/me")).body;
  assert.deepEqual([home.support, home.school.name, home.can.platform, (await team("/students")).body.map((x) => x.name)], [false, "Team School", true, ["Own child"]]);
  // The school is told that someone looked.
  assert.deepEqual((await owner("/audit")).body.filter((a) => a.action.startsWith("support.")).map((a) => [a.action, a.who]), [["support.opened", "School247 support"]]);
  // Time spent looking is not counted as the school's own use.
  const row = (await team("/platform/schools")).body.schools.find((x) => x.id === id);
  assert.ok(row.requests <= 5, `the school made about four requests, counted ${row.requests}`);

  // Someone taken off the team loses support view at once, even with the same sign-in.
  await team(`/platform/schools/${id}/support`, {});
  await s.db.query("UPDATE users SET email='former@example.test' WHERE email='team@example.test'");
  assert.deepEqual([(await team("/me")).body.school.name, (await team("/platform/schools")).status], ["Team School", 403]);
});

test("slow and failed requests are kept, without anything that names a person", async (t) => {
  const s = await start(t);
  const team = await s.school("Team School", "team@example.test");
  const owner = await s.school("Green Valley", "owner@example.test");
  const kid = (await owner("/students", { name: "Asha", cls: "5", parent: "Asha parent", phone: "9800000001" })).body.id;
  await owner(`/students/${kid}`);
  await s.client()("/public/statement/Some-Private-Token-123");

  // With the limit at zero every request counts as slow, which is how this test sees them.
  const p = (await team("/platform/problems")).body;
  const paths = p.requests.map((r) => `${r.method} ${r.path}`);
  assert.ok(paths.includes("GET /api/students/:id") && paths.includes("GET /api/public/statement/:id") && paths.includes("POST /api/signup"), paths.join(", "));
  assert.equal(JSON.stringify(p).includes("Some-Private-Token-123"), false);
  assert.equal(p.requests.find((r) => r.path === "/api/students/:id").school, "Green Valley");
  assert.equal(p.requests.find((r) => r.path === "/api/public/statement/:id").school, "");
  assert.ok(p.pages.find((x) => x.path === "/api/students").n >= 1);
  assert.deepEqual([p.messages, p.runs], [[], []]);
  const row = (await team("/platform/schools")).body.schools.find((x) => x.name === "Green Valley");
  assert.ok(row.slow === 2 && row.requests === 2 && row.errors === 0, JSON.stringify(row)); // signing up is not yet the school's own request
});

test("without a team email set, nobody has the console", async (t) => {
  const s = await start(t, {});
  const owner = await s.school("Green Valley", "owner@example.test");
  assert.deepEqual([(await owner("/me")).body.can.platform, (await owner("/me")).body.support, (await owner("/platform/schools")).status], [false, false, 403]);
});
