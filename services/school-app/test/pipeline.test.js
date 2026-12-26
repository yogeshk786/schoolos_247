import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { createSender } from "../server/whatsapp.js";

const TEMPLATES = Object.fromEntries(["ABSENT", "REMINDER", "RECEIPT", "NUDGE", "DUE_SOON", "SUMMARY", "NOTICE"].map((k) => [`WHATSAPP_TEMPLATE_${k}`, "school_update"]));
const BASE = { WHATSAPP_TOKEN: "test-token", WHATSAPP_PHONE_ID: "1", WHATSAPP_APP_SECRET: "test-app-secret", WHATSAPP_VERIFY_TOKEN: "test-verify", WHATSAPP_SEND_HOURS: "00:00-24:00", ...TEMPLATES };

/* Stands in for WhatsApp. plan holds, for a phone number, the replies to give before it starts accepting. */
async function start(t, extra = {}) {
  const calls = [];
  const plan = new Map();
  const fetcher = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const next = (plan.get(body.to) || []).shift();
    if (next === "down") throw new Error("socket hang up");
    const reply = next || { status: 200, json: { messages: [{ id: `wamid.${calls.length}` }] } };
    return { ok: reply.status < 300, status: reply.status, json: async () => reply.json };
  };
  const env = { ...BASE, ...extra };
  const db = await openDb();
  const server = createApp({ db, env, sender: createSender(env, fetcher) }).listen(0, "127.0.0.1");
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
  const hook = (payload, secret = env.WHATSAPP_APP_SECRET) => {
    const raw = JSON.stringify(payload);
    return fetch(base + "/whatsapp/webhook", { method: "POST", body: raw, headers: { "Content-Type": "application/json", "x-hub-signature-256": "sha256=" + createHmac("sha256", secret).update(raw).digest("hex") } });
  };
  const owner = client();
  await owner("/signup", { school: "Pipe School", name: "Owner", email: `pipe${Math.random()}@example.test`, password: "test-password-1" });
  const add = async (name, phone, due = "2020-01-01") => {
    const id = (await owner("/students", { name, cls: "5", parent: `${name} parent`, phone })).body.id;
    await owner(`/students/${id}/charges`, { title: "Tuition", amount: 1000, due_date: due });
    return id;
  };
  const byName = async () => Object.fromEntries((await owner("/messages")).body.map((m) => [m.recipient.split(" ")[0] + ":" + m.kind, m]));
  return { db, base, owner, client, add, hook, plan, calls, byName };
}

const temporary = { status: 500, json: { error: { code: 131016, message: "Service unavailable" } } };
const permanent = { status: 400, json: { error: { code: 131026, message: "Message undeliverable", error_data: { details: "This number is not on WhatsApp." } } } };

test("a message is queued, sent, retried or refused, and then confirmed by WhatsApp", async (t) => {
  const s = await start(t);
  const [good, busy, wrong, quiet] = [await s.add("Good", "5000000801"), await s.add("Busy", "5000000802"), await s.add("Wrong", "5000000803"), await s.add("Quiet", "5000000804")];
  s.plan.set("915000000802", [temporary]);
  s.plan.set("915000000803", [permanent]);

  // The address check Meta makes once, and a parent replying STOP.
  assert.equal(await (await fetch(`${s.base}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=4321`)).text(), "4321");
  assert.equal((await fetch(`${s.base}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=4321`)).status, 403);
  const stop = { entry: [{ changes: [{ value: { messages: [{ from: "915000000804", type: "text", text: { body: " stop " } }] } }] }] };
  assert.equal((await s.hook(stop, "not-the-secret")).status, 401, "an unsigned event is refused");
  assert.equal((await s.hook(stop)).status, 200);

  assert.equal((await s.owner("/messages/approve", { kind: "reminder", ids: [good, busy, wrong, quiet] })).body.queued, 4);
  let m = await s.byName();
  assert.deepEqual([m["Good:reminder"].status, m["Busy:reminder"].status, m["Wrong:reminder"].status, m["Quiet:reminder"].status], ["sent", "queued", "failed", "skipped"]);
  assert.deepEqual([m["Busy:reminder"].attempts, m["Wrong:reminder"].error, s.calls.some((c) => c.to === "915000000804")], [1, "This number is not on WhatsApp.", false]);
  assert.equal(s.calls[0].template.components[0].parameters[0].text.includes("\n"), false, "template text carries no new lines");

  // The busy number is not tried again until its wait is over; then it goes.
  assert.equal((await s.owner("/messages/send-waiting", {})).body.sent, 0);
  await s.db.query("UPDATE messages SET next_try = now() WHERE status='queued'");
  assert.equal((await s.owner("/messages/send-waiting", {})).body.sent, 1);
  // The owner tries the refused one again after correcting the number.
  assert.equal((await s.owner(`/messages/${m["Wrong:reminder"].id}/retry`, {})).body.sent, 1);
  assert.equal((await s.owner(`/messages/${m["Good:reminder"].id}/retry`, {})).status, 404);

  // Delivery reports: delivered, then read; and a late failure for one WhatsApp had accepted.
  const ids = await s.db.query("SELECT recipient, provider_id FROM messages WHERE status='sent' ORDER BY id");
  const idOf = (name) => ids.find((r) => r.recipient.startsWith(name)).provider_id;
  const statuses = (list) => ({ entry: [{ changes: [{ value: { statuses: list } }] }] });
  await s.hook(statuses([{ id: idOf("Good"), status: "delivered", timestamp: "1798000000" }, { id: idOf("Good"), status: "read", timestamp: "1798000060" },
    { id: idOf("Busy"), status: "failed", timestamp: "1798000000", errors: [{ code: 131026, title: "Message undeliverable", error_data: { details: "The phone was unreachable." } }] },
    { id: "wamid.someone-else", status: "delivered", timestamp: "1798000000" }]));
  m = await s.byName();
  assert.ok(m["Good:reminder"].delivered_at && m["Good:reminder"].read_at);
  assert.deepEqual([m["Busy:reminder"].status, m["Busy:reminder"].error, m["Wrong:reminder"].delivered_at], ["failed", "The phone was unreachable.", null]);

  // No number gets more than five messages a day, receipts aside; a receipt still goes.
  for (let i = 0; i < 4; i++) await s.owner("/messages/approve", { kind: "reminder", ids: [good] });
  await s.owner("/messages/approve", { kind: "reminder", ids: [good] });
  const all = (await s.owner("/messages")).body.filter((x) => x.recipient.startsWith("Good"));
  assert.deepEqual([all.filter((x) => x.status === "sent").length, all.filter((x) => x.status === "skipped").length], [5, 1]);
  assert.equal((await s.owner(`/students/${good}/payments`, { amount: 100, mode: "Cash" })).body.message.status, "sent");

  // A test message to yourself needs your own number.
  assert.equal((await s.owner("/messages/test", {})).status, 400);
  await s.owner(`/users/${(await s.owner("/me")).body.user.id}/phone`, { phone: "5000000899" }, "PUT");
  assert.equal((await s.owner("/messages/test", {})).body.status, "sent");
  const stats = (await s.owner("/automations")).body.pipeline;
  assert.deepEqual([stats.mode, stats.queued, stats.failed, stats.delivered, stats.read, stats.receipts], ["cloud", 0, 1, 1, 1, true]);
});

test("at night only receipts go, and a school's daily limit holds the rest until tomorrow", async (t) => {
  const night = await start(t, { WHATSAPP_SEND_HOURS: "00:00-00:00" });
  const a = await night.add("Night", "5000000811");
  await night.owner("/messages/approve", { kind: "reminder", ids: [a] });
  assert.equal((await night.byName())["Night:reminder"].status, "queued");
  assert.equal((await night.owner(`/students/${a}/payments`, { amount: 100, mode: "Cash" })).body.message.status, "sent");
  assert.equal(night.calls.length, 1);

  const capped = await start(t, { WHATSAPP_DAILY_LIMIT: "1" });
  const ids = [await capped.add("One", "5000000821"), await capped.add("Two", "5000000822")];
  await capped.owner("/messages/approve", { kind: "reminder", ids });
  const m = await capped.byName();
  assert.deepEqual([m["One:reminder"].status, m["Two:reminder"].status, m["Two:reminder"].attempts], ["sent", "queued", 0]);
  assert.match(m["Two:reminder"].error, /daily limit of 1/);
});

test("one automation failing is recorded and does not stop the others, and what they write is sent", async (t) => {
  const s = await start(t);
  await s.add("Late", "5000000831");
  for (const key of ["fee_reminder", "weekly_summary"]) await s.owner(`/automations/${key}`, { enabled: true }, "PUT");
  await s.db.query("ALTER TABLE school_app.leave_requests RENAME TO leave_gone");
  const first = Object.fromEntries((await s.owner("/automations/run", {})).body.results.map((r) => [r.key, r]));
  assert.deepEqual([first.fee_reminder.count, first.weekly_summary.failed], [1, true]);
  assert.equal(s.calls.length, 1, "the reminder went out although the summary failed");
  const broken = (await s.owner("/automations")).body;
  assert.deepEqual(broken.history.filter((r) => r.failed).map((r) => r.key), ["weekly_summary"]);
  assert.equal(broken.list.find((a) => a.key === "weekly_summary").last.failed, true);
  await s.db.query("ALTER TABLE school_app.leave_gone RENAME TO leave_requests");
  // The next run tries the failed one again, and leaves the one that worked alone.
  const second = (await s.owner("/automations/run", {})).body.results;
  assert.deepEqual(second.map((r) => [r.key, Boolean(r.failed)]), [["weekly_summary", false]]);
  assert.equal((await s.owner("/today")).body.trouble.runs, 0, "once it has run properly, Home stops warning");
});
