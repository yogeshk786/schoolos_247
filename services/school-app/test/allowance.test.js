import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { createSender } from "../server/whatsapp.js";

/* School247's own shared number, with one template for every kind of message, and an allowance of two messages a month. */
const ENV = { WHATSAPP_TOKEN: "test-token", WHATSAPP_PHONE_ID: "1", WHATSAPP_TEMPLATE: "school_update", SEND_HOURS: "00:00-24:00",
  CHANNEL_SECRET: "test-channel-secret", MESSAGE_ALLOWANCE: "2", PLATFORM_ADMINS: "Platform@Example.test, second@example.test" };

async function start(t, env = ENV) {
  const sent = { whatsapp: [], email: [] };
  const fetcher = async (_url, init) => { sent.whatsapp.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${sent.whatsapp.length}` }] }) }; };
  const mailer = async () => ({ sendMail: async (mail) => { sent.email.push(mail); return { messageId: `mail-${sent.email.length}` }; } });
  const db = await openDb();
  const server = createApp({ db, env, sender: createSender(env, fetcher), fetcher, mailer }).listen(0, "127.0.0.1");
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
  const school = async (name, email) => {
    const who = client();
    await who("/signup", { school: name, name: "Owner", email, password: "test-password-1" });
    who.add = async (child, phone, mail = "") => {
      const id = (await who("/students", { name: child, cls: "5", parent: `${child} parent`, phone, email: mail })).body.id;
      await who(`/students/${id}/charges`, { title: "Tuition", amount: 1500, due_date: "2020-01-01" });
      return id;
    };
    who.of = async (child) => (await who("/messages")).body.filter((m) => m.recipient.startsWith(child)).sort((a, b) => b.id - a.id)[0];
    return who;
  };
  return { db, client, school, sent };
}

test("one subscription: the shared number sends for every school, up to each school's monthly allowance", async (t) => {
  const s = await start(t);
  const you = await s.school("First School", "platform@example.test");
  const [a, b, c, d] = [await you.add("Asha", "9800000001"), await you.add("Bina", "9800000002"), await you.add("Chetan", "9800000003"), await you.add("Divya", "9800000004", "divya-parent@example.test")];

  // Nothing to connect: WhatsApp is included, and the meter starts at nothing.
  let page = (await you("/channels")).body;
  assert.deepEqual([page.shared, page.usage.used, page.usage.allowance, page.usage.left, page.list.some((x) => x.connected), (await you("/me")).body.whatsapp], [true, 0, 2, 2, false, "cloud"]);

  // Three reminders at once with an allowance of two: exactly two go, although three are sent side by side. The third waits for a tap.
  await you("/messages/approve", { kind: "reminder", ids: [a, b, c] });
  const list = (await you("/messages")).body;
  assert.deepEqual([list.filter((m) => m.status === "sent").length, list.filter((m) => m.status === "ready").length, s.sent.whatsapp.length], [2, 1, 2]);
  assert.match(list.find((m) => m.status === "ready").error, /allowance is used up/);
  assert.equal(s.sent.whatsapp[0].template.name, "school_update", "one template serves every kind of message");
  const usage = (await you("/automations")).body.pipeline.usage;
  assert.deepEqual([usage.used, usage.left, /^\d{4}-\d{2}-01$/.test(usage.resets)], [2, 0, true]);
  assert.equal((await you("/today")).body.trouble.allowance, usage.resets);
  // A receipt is paid for like any other message, so it waits too.
  assert.equal((await you(`/students/${a}/payments`, { amount: 100, mode: "Cash" })).body.message.status, "ready");
  assert.equal(s.sent.whatsapp.length, 2);

  // The school's own email is not School247's cost: over the allowance, a parent with an email address is still reached.
  await you("/channels/email", { host: "smtp.example.test", port: "465", from_email: "office@example.test" }, "PUT");
  await you("/messages/approve", { kind: "reminder", ids: [d] });
  const mail = await you.of("Divya");
  assert.deepEqual([mail.status, mail.channel, s.sent.email.length, s.sent.whatsapp.length], ["sent", "email", 1, 2]);
  assert.equal((await you("/channels")).body.usage.used, 2, "email does not count");

  // School247 sees every school and can give one a larger allowance. A school owner cannot.
  const other = await s.school("Second School", "owner2@example.test");
  const e = await other.add("Esha", "9800000005");
  assert.deepEqual([(await you("/me")).body.can.platform, (await other("/me")).body.can.platform], [true, false]);
  assert.deepEqual([(await other("/platform/schools")).status, (await other("/platform/schools/1", { allowance: 99999 }, "PUT")).status], [403, 403]);
  let all = (await you("/platform/schools")).body;
  assert.deepEqual([all.shared, all.standard, all.used, all.schools.map((x) => [x.name, x.students, x.used, x.allowance, x.custom])],
    [true, 2, 2, [["First School", 4, 2, 2, false], ["Second School", 1, 0, 2, false]]]);
  const first = all.schools[0].id;
  assert.equal((await you(`/platform/schools/${first}`, { allowance: -1 }, "PUT")).status, 400);
  assert.equal((await you(`/platform/schools/${first}`, { allowance: 4 }, "PUT")).status, 200);
  await you("/messages/approve", { kind: "reminder", ids: [c] });
  assert.deepEqual([(await you.of("Chetan")).status, (await you("/channels")).body.usage.used, (await you("/today")).body.trouble.allowance], ["sent", 3, ""]);

  // The second school has its own count, and its messages are not held back by the first school's.
  await other("/messages/approve", { kind: "reminder", ids: [e] });
  assert.deepEqual([(await other.of("Esha")).status, (await other("/channels")).body.usage.used], ["sent", 1]);
  all = (await you("/platform/schools")).body;
  assert.deepEqual(all.schools.map((x) => [x.used, x.allowance, x.custom]), [[3, 4, true], [1, 2, false]]);

  // Last month's messages are not counted, and going back to the standard allowance works.
  await s.db.query("UPDATE messages SET sent_at = sent_at - interval '40 days' WHERE billed AND school_id=$1", [first]);
  assert.equal((await you("/channels")).body.usage.used, 0);
  await you(`/platform/schools/${first}`, { allowance: null }, "PUT");
  assert.deepEqual([(await you("/channels")).body.usage.allowance, (await you("/platform/schools")).body.schools[0].custom], [2, false]);
});

test("a school with its own number is not counted, and without a shared number there is no meter", async (t) => {
  const s = await start(t);
  const own = await s.school("Own Number School", "own@example.test");
  const a = await own.add("Asha", "9800000011");
  await own("/channels/whatsapp", { token: "test-own-token", phone_id: "777", template: "school_update" }, "PUT");
  for (let i = 0; i < 3; i++) await own("/messages/approve", { kind: "reminder", ids: [a] });
  const page = (await own("/channels")).body;
  assert.deepEqual([page.shared, page.usage, (await own("/messages")).body.filter((m) => m.status === "sent").length], [false, null, 3]);
  assert.equal((await s.db.query("SELECT count(*)::int AS n FROM messages WHERE billed"))[0].n, 0);

  const none = await start(t, { CHANNEL_SECRET: "test-channel-secret" });
  const plain = await none.school("Plain School", "plain@example.test");
  const body = (await plain("/channels")).body;
  assert.deepEqual([body.shared, body.usage, (await plain("/me")).body.whatsapp, (await plain("/me")).body.can.platform], [false, null, "link", false]);
});
