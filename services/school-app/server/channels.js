/*
 * Each school connects its own ways of sending: WhatsApp Business, SMS (MSG91) and email (any SMTP mailbox).
 * Keys and passwords are encrypted before they are stored and are never sent back to the browser.
 * A message tries the school's channels in order (WhatsApp, then SMS, then email) and moves to the next
 * when one refuses it for good.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { ApiError, bad, text, whole, token } from "./util.js";
import { can, audit } from "./access.js";
import { createSender } from "./whatsapp.js";

export const ORDER = ["whatsapp", "sms", "email"];
const KINDS = ["reminder", "due_soon", "receipt", "absent", "notice", "enquiry", "nudge", "summary"];
/* What each channel stores. Settings are shown again in the form; secrets never are. */
const SPEC = {
  whatsapp: { settings: ["phone_id", "template", "language"], secrets: ["token", "app_secret"], required: ["phone_id", "template", "token"] },
  sms: { settings: KINDS.map((k) => `tpl_${k}`), secrets: ["authkey"], required: ["authkey"] },
  email: { settings: ["host", "port", "user", "from_name", "from_email"], secrets: ["password"], required: ["host", "port", "from_email"] },
};
const SUBJECT = { reminder: "Fee reminder", due_soon: "Fee due soon", receipt: "Fee receipt", absent: "Absent today", notice: "School notice", enquiry: "Your admission enquiry", nudge: "Reminder", summary: "Weekly summary" };

const again = (message) => Object.assign(new Error(message), { retry: true });

/* AES-256-GCM with a key made from CHANNEL_SECRET. Without that secret nothing can be saved or read. */
function vault(env) {
  const secret = env.CHANNEL_SECRET?.trim();
  const key = secret && createHash("sha256").update(secret).digest();
  const need = () => { if (!key) throw new ApiError(503, "Channels cannot be saved yet. The site owner has to add CHANNEL_SECRET first."); };
  return {
    ready: Boolean(key),
    seal(value) {
      need();
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
    },
    open(sealed) {
      if (!sealed) return {};
      need();
      const raw = Buffer.from(sealed, "base64");
      const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
      decipher.setAuthTag(raw.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
    },
  };
}

export function createChannels({ db, env, sender, fetcher = fetch, mailer }) {
  const safe = vault(env);
  const cache = new Map();
  /* null when the keys were locked with a different CHANNEL_SECRET, so the school can be asked to enter them again. */
  const unlock = (sealed) => { try { return safe.open(sealed); } catch (err) { if (err instanceof ApiError) throw err; return null; } };
  const transport = mailer || (async (c) => (await import("nodemailer")).default.createTransport(c));

  /* One sender for each channel. Each resolves with the provider's id, or throws with retry: true when trying again can help. */
  const build = {
    whatsapp: (s, x) => createSender({ WHATSAPP_TOKEN: x.token, WHATSAPP_PHONE_ID: s.phone_id, WHATSAPP_TEMPLATE_LANG: s.language || "en",
      ...Object.fromEntries([...KINDS, "test"].map((k) => [`WHATSAPP_TEMPLATE_${k.toUpperCase()}`, s.template])) }, fetcher),
    sms: (s, x) => ({
      supports: (kind) => Boolean(s[`tpl_${kind}`]),
      async send(m) {
        // The template's ##names## are filled from the message's details. MSG91 matches them exactly, in the case they are written.
        const values = Object.fromEntries(Object.entries(m.vars || {}).map(([k, v]) => [k, String(v)]));
        let res;
        try {
          res = await fetcher("https://control.msg91.com/api/v5/flow", {
            method: "POST", signal: AbortSignal.timeout(15000),
            headers: { accept: "application/json", authkey: x.authkey, "content-type": "application/json" },
            body: JSON.stringify({ template_id: s[`tpl_${m.kind}`], short_url: "0", recipients: [{ mobiles: m.phone, ...values }] }),
          });
        } catch { throw again("The SMS service could not be reached."); }
        const info = await res.json().catch(() => ({}));
        if (!res.ok || info.type !== "success") throw Object.assign(new Error(String(info.message || `The SMS service returned ${res.status}.`).slice(0, 200)), { retry: res.status === 429 || res.status >= 500 });
        return { id: String(info.message || "") };
      },
    }),
    email: (s, x) => ({
      async send(m) {
        const school = m.vars?.school || s.from_name || "School";
        try {
          const mail = await transport({ host: s.host, port: Number(s.port), secure: Number(s.port) === 465, auth: s.user ? { user: s.user, pass: x.password } : undefined, connectionTimeout: 10000, socketTimeout: 15000 });
          const info = await mail.sendMail({ from: { name: s.from_name || school, address: s.from_email }, to: m.email, subject: `${SUBJECT[m.kind] || "Message"} from ${school}`, text: m.body });
          return { id: String(info?.messageId || "") };
        } catch (err) {
          // A mail server answers 4xx for "try later" and 5xx for "no".
          const temporary = (err.responseCode >= 400 && err.responseCode < 500) || ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS"].includes(err.code);
          throw Object.assign(new Error(String(err.response || err.message || "The email could not be sent.").slice(0, 200)), { retry: temporary });
        }
      },
    }),
  };

  /* The channels a school can send through right now. A WhatsApp account set for the whole site is used when the school has none of its own. */
  async function forSchool(schoolId) {
    const hit = cache.get(schoolId);
    if (hit && Date.now() - hit.at < 30000) return hit.set;
    const set = {};
    if (safe.ready) {
      for (const row of await db.query("SELECT kind, settings, secrets FROM channels WHERE school_id=$1 AND enabled", [schoolId])) {
        try { set[row.kind] = build[row.kind](JSON.parse(row.settings), safe.open(row.secrets)); } catch (err) { console.error(`Channel ${row.kind} of school ${schoolId} could not be read:`, err.message); }
      }
    }
    if (!set.whatsapp && sender.mode === "cloud") set.whatsapp = sender;
    cache.set(schoolId, { at: Date.now(), set });
    return set;
  }
  /* The next channel that can reach this person and has not already refused the message. */
  function route(m, set) {
    const tried = (m.tried || "").split(",");
    return ORDER.find((c) => set[c] && !tried.includes(c) && (c === "email" ? m.email : m.phone) && (!set[c].supports || set[c].supports(m.kind))) || null;
  }

  const row = (school, kind) => db.query("SELECT kind, enabled, settings, secrets, hook FROM channels WHERE school_id=$1 AND kind=$2", [school, kind]).then((r) => r[0]);
  const kindOf = (req) => { if (!SPEC[req.params.kind]) throw new ApiError(404, "Unknown channel."); return req.params.kind; };

  function routes(app, api, { outbox, link }) {
    api.get("/channels", can("setup"), async (req, res) => {
      const rows = await db.query("SELECT kind, enabled, settings, secrets, hook FROM channels WHERE school_id=$1", [req.user.school_id]);
      res.json({
        ready: safe.ready,
        list: ORDER.map((kind) => {
          const r = rows.find((x) => x.kind === kind);
          const settings = r ? JSON.parse(r.settings) : {};
          const secrets = r && safe.ready ? unlock(r.secrets) : null;
          return { kind, connected: Boolean(r?.enabled && secrets), unreadable: Boolean(r && safe.ready && !secrets), settings: Object.fromEntries(SPEC[kind].settings.map((k) => [k, settings[k] || ""])),
            // Only whether a secret is saved, never the secret.
            saved: Object.fromEntries(SPEC[kind].secrets.map((k) => [k, Boolean(secrets?.[k])])),
            ...(kind === "whatsapp" && r ? { hookUrl: link(req, `/api/portal/whatsapp/hook/${r.hook}`), verify: settings.verify } : {}) };
        }),
      });
    });

    api.put("/channels/:kind", can("setup"), async (req, res) => {
      const kind = kindOf(req);
      const old = await row(req.user.school_id, kind);
      const settings = { ...(old ? JSON.parse(old.settings) : {}) };
      const secrets = { ...(old && unlock(old.secrets)) };
      for (const k of SPEC[kind].settings) if (req.body[k] !== undefined) settings[k] = text(req.body[k], k, { required: false, max: 200 });
      // A secret left empty keeps the one already saved.
      for (const k of SPEC[kind].secrets) if (req.body[k]) secrets[k] = text(req.body[k], k, { max: 2000 });
      const missing = SPEC[kind].required.filter((k) => !(settings[k] || secrets[k]));
      if (missing.length) throw bad(`Fill in: ${missing.join(", ").replaceAll("_", " ")}.`);
      if (kind === "email") {
        settings.port = String(whole(settings.port, "Port", { min: 1, max: 65535 }));
        if (!/^\S+@\S+\.\S+$/.test(settings.from_email)) throw bad("The From address does not look like an email address.");
      }
      if (kind === "sms" && !KINDS.some((k) => settings[`tpl_${k}`])) throw bad("Add at least one SMS template ID.");
      if (kind === "whatsapp") settings.verify ||= token();
      await db.query(`INSERT INTO channels (school_id, kind, enabled, settings, secrets, hook) VALUES ($1,$2,TRUE,$3,$4,$5)
        ON CONFLICT (school_id, kind) DO UPDATE SET enabled=TRUE, settings=excluded.settings, secrets=excluded.secrets, updated_at=now()`,
      [req.user.school_id, kind, JSON.stringify(settings), safe.seal(secrets), old?.hook || token()]);
      cache.delete(req.user.school_id);
      await audit(db.query, req.user, "channel.connected", "channel", null, { kind });
      res.json({ ok: true });
    });

    api.post("/channels/:kind/disconnect", can("setup"), async (req, res) => {
      const kind = kindOf(req);
      await db.query("DELETE FROM channels WHERE school_id=$1 AND kind=$2", [req.user.school_id, kind]);
      cache.delete(req.user.school_id);
      await audit(db.query, req.user, "channel.disconnected", "channel", null, { kind });
      res.json({ ok: true });
    });

    /* Sends one message through this channel alone, to the signed-in person, and says plainly whether it worked. */
    api.post("/channels/:kind/test", can("setup"), async (req, res) => {
      const kind = kindOf(req);
      cache.delete(req.user.school_id);
      const channel = (await forSchool(req.user.school_id))[kind];
      if (!channel || channel === sender) throw bad("Save this channel first.");
      const me = (await db.query("SELECT u.name, u.phone, u.email, s.name AS school FROM users u JOIN schools s ON s.id = u.school_id WHERE u.id=$1", [req.user.id]))[0];
      if (kind !== "email" && !me.phone) throw bad("Add your own phone number in Settings first, so the test has somewhere to go.");
      const body = `Test message from School247 for ${me.school}. Sending works.`;
      const sms = kind === "sms" && KINDS.find((k) => channel.supports(k));
      try {
        await channel.send({ kind: sms || "test", phone: me.phone, email: me.email, body,
          vars: { parent: me.name, student: "Test Student", class: "5-A", amount: "100", balance: "0", date: "today", school: me.school, link: link(req, "/portal"), title: "Test", text: body, receipt: "0", name: me.name } });
        res.json({ ok: true, to: kind === "email" ? me.email : me.phone });
      } catch (err) {
        throw bad(`It did not send: ${err.message}`);
      }
    });

    /* Each school's own WhatsApp app reports here. The address carries a random part that picks out the school. */
    const school = async (req) => (await db.query("SELECT school_id, settings, secrets FROM channels WHERE kind='whatsapp' AND hook=$1 AND enabled", [String(req.params.hook)]))[0];
    app.get("/api/whatsapp/hook/:hook", async (req, res) => {
      const found = await school(req);
      if (!found || req.query["hub.mode"] !== "subscribe" || req.query["hub.verify_token"] !== JSON.parse(found.settings).verify) return res.status(403).json({ error: "Not allowed." });
      res.type("text/plain").send(String(req.query["hub.challenge"] || ""));
    });
    app.post("/api/whatsapp/hook/:hook", async (req, res) => {
      const found = await school(req);
      const secret = found && unlock(found.secrets)?.app_secret;
      const given = Buffer.from(req.get("x-hub-signature-256") || "");
      const wanted = Buffer.from(secret ? "sha256=" + createHmac("sha256", secret).update(req.raw || Buffer.alloc(0)).digest("hex") : "");
      if (!secret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw new ApiError(401, "Not allowed.");
      await outbox.events(req.body, found.school_id);
      res.json({ ok: true });
    });
  }

  return { forSchool, route, routes, reports: async (schoolId) => {
    const r = await row(schoolId, "whatsapp");
    return r ? Boolean(r.enabled && safe.ready && unlock(r.secrets)?.app_secret) : Boolean(env.WHATSAPP_APP_SECRET?.trim() && env.WHATSAPP_VERIFY_TOKEN?.trim());
  } };
}
