import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

/* Stand-ins for Meta, MSG91 and a mail server. Each records what it was asked to send. */
async function start(t, env = { CHANNEL_SECRET: "test-channel-secret", SEND_HOURS: "00:00-24:00" }) {
  const sent = { whatsapp: [], sms: [], email: [] };
  const refuse = new Set();
  const fetcher = async (url, init) => {
    const body = JSON.parse(init.body);
    if (String(url).includes("msg91")) {
      sent.sms.push({ authkey: init.headers.authkey, ...body });
      return { ok: true, status: 200, json: async () => ({ type: "success", message: `sms-${sent.sms.length}` }) };
    }
    sent.whatsapp.push({ auth: init.headers.Authorization, url: String(url), ...body });
    return refuse.has(body.to)
      ? { ok: false, status: 400, json: async () => ({ error: { code: 131026, error_data: { details: "This number is not on WhatsApp." } } }) }
      : { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${sent.whatsapp.length}` }] }) };
  };
  const mailer = async (config) => ({ sendMail: async (mail) => { sent.email.push({ config, ...mail }); return { messageId: `mail-${sent.email.length}` }; } });
  const db = await openDb();
  const server = createApp({ db, env, fetcher, mailer }).listen(0, "127.0.0.1");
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
  const owner = client();
  await owner("/signup", { school: "Channel School", name: "Owner", email: "channels-owner@example.test", password: "test-password-1" });
  const add = async (name, phone, email = "") => {
    const id = (await owner("/students", { name, cls: "5", parent: `${name} parent`, phone, email })).body.id;
    await owner(`/students/${id}/charges`, { title: "Tuition", amount: 1500, due_date: "2020-01-01" });
    return id;
  };
  const remind = async (id) => { await owner("/messages/approve", { kind: "reminder", ids: [id] }); return (await owner("/messages")).body.find((m) => m.status !== "ready" || true); };
  return { db, base, owner, client, add, remind, sent, refuse };
}

test("a school connects email, SMS and WhatsApp itself, and messages take the first channel that works", async (t) => {
  const s = await start(t);
  const [mailOnly, both, noWhatsApp] = [await s.add("Mail", "", "mail-parent@example.test"), await s.add("Both", "5000000901", "both-parent@example.test"), await s.add("Texter", "5000000902")];

  // Nothing connected: messages wait for a tap, and a parent with only an email address cannot be reached.
  let page = (await s.owner("/channels")).body;
  assert.deepEqual([page.ready, page.list.map((c) => c.kind), page.list.some((c) => c.connected), (await s.owner("/me")).body.whatsapp], [true, ["whatsapp", "sms", "email"], false, "link"]);
  assert.deepEqual((await s.owner("/messages/preview", { kind: "reminder", ids: [mailOnly] })).body.noPhone.length, 1);

  // Email: saved, the password never comes back, and it is not stored readable.
  assert.equal((await s.owner("/channels/email", { host: "smtp.example.test", port: "70000", from_email: "office@example.test" }, "PUT")).status, 400);
  assert.equal((await s.owner("/channels/email", { host: "smtp.example.test", port: "465", user: "office", password: "test-mail-password", from_name: "Channel School", from_email: "office@example.test" }, "PUT")).status, 200);
  page = (await s.owner("/channels")).body;
  const email = page.list.find((c) => c.kind === "email");
  assert.deepEqual([email.connected, email.saved.password, email.settings.host, JSON.stringify(page).includes("test-mail-password")], [true, true, "smtp.example.test", false]);
  assert.ok(!JSON.stringify(await s.db.query("SELECT settings, secrets FROM channels")).includes("test-mail-password"), "encrypted at rest");
  assert.deepEqual([(await s.owner("/channels/email/test", {})).body.to, s.sent.email.at(-1).config.auth.pass, (await s.owner("/me")).body.whatsapp], ["channels-owner@example.test", "test-mail-password", "cloud"]);
  // Saving again without the password keeps the old one.
  await s.owner("/channels/email", { host: "smtp.example.test", port: "587", from_email: "office@example.test" }, "PUT");
  await s.owner("/messages/approve", { kind: "reminder", ids: [mailOnly, noWhatsApp] });
  let list = (await s.owner("/messages")).body;
  const of = (name) => list.find((m) => m.recipient.startsWith(name));
  assert.deepEqual([of("Mail").status, of("Mail").channel, of("Texter").status, of("Texter").error], ["sent", "email", "failed", "No connected channel can reach this person."]);
  const mail = s.sent.email.at(-1);
  assert.deepEqual([mail.to, mail.subject, mail.config.port, mail.config.auth.pass, /₹1,500/.test(mail.text)], ["mail-parent@example.test", "Fee reminder from Channel School", 587, "test-mail-password", true]);

  // SMS: only kinds with a template go, and the template's names are filled in.
  assert.equal((await s.owner("/channels/sms", { authkey: "test-sms-key" }, "PUT")).status, 400, "needs a template");
  await s.owner("/channels/sms", { authkey: "test-sms-key", tpl_reminder: "tpl-rem" }, "PUT");
  assert.equal((await s.owner(`/messages/${of("Texter").id}/retry`, {})).body.sent, 1);
  const sms = s.sent.sms.at(-1);
  assert.deepEqual([sms.authkey, sms.template_id, sms.recipients[0].mobiles, sms.recipients[0].student, sms.recipients[0].amount, sms.recipients[0].school], ["test-sms-key", "tpl-rem", "915000000902", "Texter", "1500", "Channel School"]);

  // WhatsApp comes first once connected; a number that is not on WhatsApp falls to SMS, and a kind with no SMS template falls to email.
  await s.owner("/channels/whatsapp", { token: "test-wa-token", phone_id: "777", template: "school_update", app_secret: "test-wa-secret" }, "PUT");
  await s.owner("/messages/approve", { kind: "reminder", ids: [both] });
  list = (await s.owner("/messages")).body;
  assert.deepEqual([list[0].channel === "whatsapp" || list.some((m) => m.channel === "whatsapp" && m.recipient.startsWith("Both")), s.sent.whatsapp.at(-1).auth, s.sent.whatsapp.at(-1).url.includes("/777/messages")], [true, "Bearer test-wa-token", true]);
  s.refuse.add("915000000902");
  await s.owner("/messages/approve", { kind: "reminder", ids: [noWhatsApp] });
  await s.owner("/messages/send-waiting", {});
  list = (await s.owner("/messages")).body;
  const second = list.filter((m) => m.recipient.startsWith("Texter")).sort((a, b) => b.id - a.id)[0];
  assert.deepEqual([second.status, second.channel], ["sent", "sms"]);
  s.refuse.add("915000000901");
  await s.owner("/attendance", { records: { [both]: "absent" } });
  await s.owner("/messages/approve", { kind: "absent", ids: [both] });
  await s.owner("/messages/send-waiting", {});
  const absent = (await s.owner("/messages")).body.find((m) => m.kind === "absent");
  assert.deepEqual([absent.status, absent.channel, s.sent.email.at(-1).subject], ["sent", "email", "Absent today from Channel School"]);

  // The school's own delivery reports: its own address, its own token and secret.
  const wa = (await s.owner("/channels")).body.list.find((c) => c.kind === "whatsapp");
  // On the website the app sits under /api/portal; here it is served at /api.
  const hook = s.base.replace(/\/api$/, "") + new URL(wa.hookUrl).pathname.replace("/api/portal", "/api");
  assert.equal(await (await fetch(`${hook}?hub.mode=subscribe&hub.verify_token=${wa.verify}&hub.challenge=77`)).text(), "77");
  assert.equal((await fetch(`${hook}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=77`)).status, 403);
  const sentId = (await s.db.query("SELECT provider_id FROM messages WHERE channel='whatsapp' ORDER BY id LIMIT 1"))[0].provider_id;
  const raw = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: sentId, status: "delivered", timestamp: "1798000000" }] } }] }] });
  const post = (secret) => fetch(hook, { method: "POST", body: raw, headers: { "Content-Type": "application/json", "x-hub-signature-256": "sha256=" + createHmac("sha256", secret).update(raw).digest("hex") } });
  assert.deepEqual([(await post("someone-else")).status, (await post("test-wa-secret")).status], [401, 200]);
  assert.ok((await s.owner("/messages")).body.find((m) => m.channel === "whatsapp").delivered_at);

  // Only the owner sees or changes channels, and another school has none of this.
  await s.owner("/users", { name: "Principal", email: "channels-principal@example.test", role: "principal", password: "test-password-2" });
  const principal = s.client();
  await principal("/login", { email: "channels-principal@example.test", password: "test-password-2" });
  assert.deepEqual([(await principal("/channels")).status, (await principal("/channels/sms/disconnect", {})).status], [403, 403]);
  const other = s.client();
  await other("/signup", { school: "Other", name: "O", email: "channels-other@example.test", password: "test-password-3" });
  assert.deepEqual([(await other("/channels")).body.list.some((c) => c.connected), (await other("/me")).body.whatsapp], [false, "link"]);

  // Disconnecting deletes the keys.
  for (const kind of ["whatsapp", "sms", "email"]) await s.owner(`/channels/${kind}/disconnect`, {});
  assert.deepEqual([(await s.db.query("SELECT 1 FROM channels")).length, (await s.owner("/me")).body.whatsapp], [0, "link"]);
});

test("without the site's encryption secret no key can be saved", async (t) => {
  const s = await start(t, {});
  assert.equal((await s.owner("/channels")).body.ready, false);
  assert.equal((await s.owner("/channels/email", { host: "smtp.example.test", port: "465", from_email: "office@example.test", password: "test-mail-password" }, "PUT")).status, 503);
  assert.equal((await s.db.query("SELECT 1 FROM channels")).length, 0);
});

test("if the encryption secret changes, the page still opens and the school can connect again", async (t) => {
  const s = await start(t);
  await s.owner("/channels/email", { host: "smtp.example.test", port: "465", from_email: "office@example.test", password: "test-mail-password" }, "PUT");
  const changed = createApp({ db: s.db, env: { CHANNEL_SECRET: "another-test-secret" } }).listen(0, "127.0.0.1");
  await new Promise((r) => changed.once("listening", r));
  t.after(() => changed.close());
  const base = `http://127.0.0.1:${changed.address().port}/api`;
  let cookie = "";
  const call = async (path, body, method = body ? "POST" : "GET") => {
    const res = await fetch(base + path, { method, headers: { cookie, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
    return { status: res.status, body: await res.json() };
  };
  await call("/login", { email: "channels-owner@example.test", password: "test-password-1" });
  const email = () => call("/channels").then((r) => r.body.list.find((c) => c.kind === "email"));
  const before = await email();
  assert.deepEqual([before.connected, before.unreadable, before.saved.password], [false, true, false]);
  assert.equal((await call("/automations")).status, 200);
  assert.equal((await call("/channels/email", { host: "smtp.example.test", port: "465", from_email: "office@example.test", password: "test-mail-password" }, "PUT")).status, 200);
  const after = await email();
  assert.deepEqual([after.connected, after.unreadable], [true, false]);
});
