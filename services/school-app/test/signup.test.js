import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";

const ENV = { CHANNEL_SECRET: "test-channel-secret", SEND_HOURS: "00:00-24:00", META_APP_ID: "1234567890", META_CONFIG_ID: "9876543210", META_APP_SECRET: "test-meta-secret", WHATSAPP_VERIFY_TOKEN: "test-verify" };

/* Stands in for Meta's Graph API. `meta` holds what Meta would know: the template's status, whether the number is registered. */
async function start(t, env = ENV) {
  const meta = { calls: [], sent: [], template: null, phoneStatus: "PENDING", pin: null };
  const ok = (json) => ({ ok: true, status: 200, json: async () => json });
  const refuse = (error, status = 400) => ({ ok: false, status, json: async () => ({ error }) });
  const fetcher = async (url, init = {}) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/v[\d.]+/, "");
    const bearer = (init.headers?.Authorization || "").replace("Bearer ", "");
    const body = init.body ? JSON.parse(init.body) : null;
    meta.calls.push(`${init.method || "GET"} ${path}`);
    if (path === "/oauth/access_token") {
      if (u.searchParams.get("client_secret") !== env.META_APP_SECRET || u.searchParams.get("client_id") !== env.META_APP_ID) return refuse({ message: "Wrong app." });
      return u.searchParams.get("code") === "good-code" ? ok({ access_token: "test-business-token", token_type: "bearer" }) : refuse({ message: "This authorization code has expired." });
    }
    if (bearer !== "test-business-token") return refuse({ message: "Invalid OAuth access token." }, 401);
    if (path === "/111/phone_numbers") return ok({ data: [{ id: "222", display_phone_number: "+91 98765 43210", verified_name: "Signup School" }] });
    if (path === "/111/subscribed_apps") return ok({ success: true });
    if (path === "/222" && u.searchParams.get("fields") === "status") return ok({ status: meta.phoneStatus, id: "222" });
    if (path === "/222/register") { meta.pin = body.pin; meta.phoneStatus = "CONNECTED"; return ok({ success: true }); }
    if (path === "/111/message_templates" && init.method === "POST") {
      if (meta.template) return refuse({ code: 100, error_subcode: 2388024, message: "Content in This Language Already Exists" });
      meta.template = { name: body.name, language: body.language, category: body.category, status: "PENDING", id: "333", components: body.components };
      return ok({ id: "333", status: "PENDING", category: "UTILITY" });
    }
    if (path === "/111/message_templates") return ok({ data: meta.template ? [{ name: meta.template.name, language: meta.template.language, status: meta.template.status, category: meta.template.category, id: "333" }] : [] });
    if (path === "/222/messages") { meta.sent.push(body); return ok({ messages: [{ id: `wamid.${meta.sent.length}` }] }); }
    return refuse({ message: `Unknown path ${path}` }, 404);
  };
  const db = await openDb();
  const server = createApp({ db, env, fetcher }).listen(0, "127.0.0.1");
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
  const hook = (payload, secret = env.META_APP_SECRET) => {
    const raw = JSON.stringify(payload);
    return fetch(base + "/whatsapp/webhook", { method: "POST", body: raw, headers: { "Content-Type": "application/json", "x-hub-signature-256": "sha256=" + createHmac("sha256", secret).update(raw).digest("hex") } });
  };
  const owner = client();
  await owner("/signup", { school: "Signup School", name: "Owner", email: `signup${Math.random()}@example.test`, password: "test-password-1" });
  const add = async (name, phone) => {
    const id = (await owner("/students", { name, cls: "5", parent: `${name} parent`, phone })).body.id;
    await owner(`/students/${id}/charges`, { title: "Tuition", amount: 1500, due_date: "2020-01-01" });
    return id;
  };
  const whatsapp = async (who = owner) => (await who("/channels")).body.list.find((c) => c.kind === "whatsapp");
  return { db, base, owner, client, add, hook, meta, whatsapp };
}

test("a school connects WhatsApp with Facebook: number registered, template created, and sending starts once Meta approves", async (t) => {
  const s = await start(t);
  const [asha, bina] = [await s.add("Asha", "9800000001"), await s.add("Bina", "9800000002")];
  const page = (await s.owner("/channels")).body;
  assert.deepEqual([page.signup, JSON.stringify(page).includes("test-meta-secret")], [{ appId: "1234567890", configId: "9876543210" }, false]);

  // A code that Facebook no longer honours, a number from some other account, and a missing number are all refused, and nothing is saved.
  assert.equal((await s.owner("/channels/whatsapp/signup", { code: "old-code", waba_id: "111", phone_number_id: "222" })).status, 400);
  assert.equal((await s.owner("/channels/whatsapp/signup", { code: "good-code", waba_id: "111", phone_number_id: "999" })).status, 400);
  assert.equal((await s.owner("/channels/whatsapp/signup", { code: "good-code", waba_id: "111" })).status, 400);
  assert.deepEqual([(await s.whatsapp()).connected, s.meta.pin, s.meta.template], [false, null, null]);

  const done = await s.owner("/channels/whatsapp/signup", { code: "good-code", waba_id: "111", phone_number_id: "222" });
  assert.deepEqual([done.status, done.body.number, done.body.templateStatus], [200, "+91 98765 43210", "PENDING"]);
  assert.match(s.meta.pin, /^\d{6}$/);
  assert.ok(s.meta.calls.includes("POST /111/subscribed_apps"));
  const body = s.meta.template.components[0];
  assert.deepEqual([s.meta.template.name, s.meta.template.language, s.meta.template.category, body.type, body.example.body_text[0].length], ["school_update", "en_US", "UTILITY", "BODY", 1]);
  assert.ok(!/^\{\{1\}\}|\{\{1\}\}$/.test(body.text.trim()), "Meta rejects a body that starts or ends with the variable");
  const stored = JSON.stringify(await s.db.query("SELECT settings, secrets FROM channels"));
  assert.ok(!stored.includes("test-business-token") && !stored.includes(s.meta.pin), "the token and PIN are encrypted");

  // Connected, but Meta has not approved the template: messages still wait for a tap.
  let wa = await s.whatsapp();
  assert.deepEqual([wa.connected, wa.via, wa.number, wa.name, wa.templateStatus, wa.hookUrl], [true, "signup", "+91 98765 43210", "Signup School", "PENDING", undefined]);
  assert.equal((await s.owner("/me")).body.whatsapp, "link");
  await s.owner("/messages/approve", { kind: "reminder", ids: [asha] });
  assert.deepEqual([(await s.owner("/messages")).body[0].status, s.meta.sent.length], ["ready", 0]);
  assert.equal((await s.owner("/channels/whatsapp/test", {})).status, 400);

  // Meta approves. Check again picks it up, and new messages go out from the school's own number.
  s.meta.template.status = "APPROVED";
  assert.equal((await s.owner("/channels/whatsapp/check", {})).body.templateStatus, "APPROVED");
  assert.deepEqual([(await s.whatsapp()).templateStatus, (await s.owner("/me")).body.whatsapp], ["APPROVED", "cloud"]);
  await s.owner("/messages/approve", { kind: "reminder", ids: [bina] });
  const sent = s.meta.sent.at(-1);
  assert.deepEqual([sent.to, sent.template.name, sent.template.language.code, /Bina/.test(sent.template.components[0].parameters[0].text)], ["919800000002", "school_update", "en_US", true]);
  let list = (await s.owner("/messages")).body;
  assert.deepEqual([list.find((m) => m.recipient.startsWith("Bina")).status, list.find((m) => m.recipient.startsWith("Bina")).channel], ["sent", "whatsapp"]);

  // Meta's reports arrive at School247's own app, signed with its secret. STOP from a parent stops this school only.
  assert.equal(await (await fetch(`${s.base}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=55`)).text(), "55");
  const id = (await s.db.query("SELECT provider_id FROM messages WHERE status='sent'"))[0].provider_id;
  const event = (value, field = "messages") => ({ object: "whatsapp_business_account", entry: [{ id: "111", changes: [{ field, value }] }] });
  assert.equal((await s.hook(event({ statuses: [{ id, status: "delivered", timestamp: "1798000000" }] }), "someone-else")).status, 401);
  assert.equal((await s.hook(event({ metadata: { phone_number_id: "222" }, statuses: [{ id, status: "delivered", timestamp: "1798000000" }], messages: [{ from: "919800000002", type: "text", text: { body: "STOP" } }] }))).status, 200);
  assert.ok((await s.owner("/messages")).body.find((m) => m.recipient.startsWith("Bina")).delivered_at);
  const school = (await s.db.query("SELECT id FROM schools WHERE name='Signup School'"))[0].id;
  assert.deepEqual(await s.db.query("SELECT phone, school_id FROM optouts"), [{ phone: "919800000002", school_id: school }]);
  await s.owner("/messages/approve", { kind: "reminder", ids: [bina] });
  list = (await s.owner("/messages")).body;
  assert.deepEqual([list[0].status, s.meta.sent.length], ["skipped", 1]);

  // Only the owner may connect, and another school is untouched.
  await s.owner("/users", { name: "Principal", email: "signup-principal@example.test", role: "principal", password: "test-password-2" });
  const principal = s.client();
  await principal("/login", { email: "signup-principal@example.test", password: "test-password-2" });
  assert.equal((await principal("/channels/whatsapp/signup", { code: "good-code", waba_id: "111", phone_number_id: "222" })).status, 403);
  const other = s.client();
  await other("/signup", { school: "Other", name: "O", email: "signup-other@example.test", password: "test-password-3" });
  assert.deepEqual([(await s.whatsapp(other)).connected, (await other("/me")).body.whatsapp], [false, "link"]);

  // The school removes School247 in Meta: the connection here goes, and messages wait for a tap again.
  assert.equal((await s.hook(event({ event: "PARTNER_REMOVED", waba_info: { waba_id: "111", owner_business_id: "444" } }, "account_update"))).status, 200);
  assert.deepEqual([(await s.whatsapp()).connected, (await s.owner("/me")).body.whatsapp], [false, "link"]);

  // Connecting again: the number is already registered and the template already exists, so neither is done twice.
  const before = s.meta.calls.length;
  assert.equal((await s.owner("/channels/whatsapp/signup", { code: "good-code", waba_id: "111", phone_number_id: "222" })).body.templateStatus, "APPROVED");
  assert.ok(!s.meta.calls.slice(before).includes("POST /222/register"));
  assert.equal((await s.owner("/me")).body.whatsapp, "cloud");
});

test("without School247's Meta app set up, the Facebook button is not offered and the keys form still works", async (t) => {
  const s = await start(t, { CHANNEL_SECRET: "test-channel-secret" });
  assert.equal((await s.owner("/channels")).body.signup, null);
  assert.equal((await s.owner("/channels/whatsapp/signup", { code: "good-code", waba_id: "111", phone_number_id: "222" })).status, 503);
  assert.equal((await s.owner("/channels/whatsapp", { token: "test-wa-token", phone_id: "777", template: "school_update" }, "PUT")).status, 200);
  const wa = await s.whatsapp();
  assert.deepEqual([wa.connected, wa.via, Boolean(wa.hookUrl)], [true, "keys", true]);
});
