/*
 * The sending pipeline. A message is written, queued, sent through one of the school's channels, and then confirmed:
 *   ready   - waits for a person to tap it (the school has no channel connected)
 *   queued  - waits for the worker below
 *   sent    - accepted by WhatsApp, the SMS service or the mail server; delivered_at and read_at come later from WhatsApp
 *   failed  - every channel that could reach the person refused it, or four tries did not get through
 *   skipped - not sent on purpose: the number opted out, or had too many messages today
 * Nothing but receipts goes out at night, and each school has a daily limit.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { ApiError, bad, clock, today, whole } from "./util.js";
import { can } from "./access.js";

const TRIES = 4;
const BACKOFF = [1, 5, 30]; // minutes to wait before the 2nd, 3rd and 4th try
const ANYTIME = ["receipt", "urgent"]; // sent at any hour, and not counted towards a person's daily limit
const PER_PERSON = 5; // messages a day to one number or address, receipts aside
const WORKERS = 3;
const STOP = new Set(["STOP", "UNSUBSCRIBE", "बंद", "बंद करें", "बंद करो"]);
const START = new Set(["START", "SUBSCRIBE", "शुरू"]);
const TZ = process.env.SCHOOL_TZ || "Asia/Kolkata";

/* A receipt still waiting to go out must not be sent once its payment is cancelled. The number is matched as the templates write it. */
export const NOT_CANCELLED = `NOT (m.kind='receipt' AND m.status<>'sent' AND EXISTS (SELECT 1 FROM payments p WHERE p.school_id=m.school_id AND p.student_id=m.student_id
  AND p.cancelled_reason IS NOT NULL AND (strpos(m.body, 'no. ' || p.receipt_no || '.') > 0 OR strpos(m.body, 'नं. ' || p.receipt_no || '।') > 0)))`;

const OVER = "This month's WhatsApp allowance is used up, so this one was not sent. Send it by hand, or ask School247 for more.";

export function createOutbox({ db, channels, usage, env, live }) {
  const dailyLimit = Number(env.WHATSAPP_DAILY_LIMIT || env.DAILY_SEND_LIMIT) || 1000;
  const [opens, closes] = (env.WHATSAPP_SEND_HOURS || env.SEND_HOURS || "08:00-20:00").split("-");
  const sentToday = (where, params) => db.query(`SELECT count(*)::int AS n FROM messages WHERE status='sent' AND (sent_at AT TIME ZONE '${TZ}')::date = $1::date AND ${where}`, [today(), ...params]).then((r) => r[0].n);
  /* A school sends by itself once it has any channel connected. Until then every message waits for a tap. */
  const auto = async (schoolId) => Object.keys(await channels.forSchool(schoolId)).length > 0;

  /* Hands freshly written messages to the queue. For a school with no channel they stay 'ready' for a tap. */
  async function push(messages) {
    if (!messages.length) return;
    const rows = await db.query("SELECT id, school_id FROM messages WHERE id = ANY($1::int[]) AND status='ready'", [messages.map((m) => m.id)]);
    for (const school of new Set(rows.map((r) => r.school_id))) {
      if (await auto(school)) await db.query("UPDATE messages SET status='queued', next_try=now() WHERE id = ANY($1::int[]) AND status='ready'", [rows.filter((r) => r.school_id === school).map((r) => r.id)]);
    }
  }

  /* Takes one message off the queue and holds it for five minutes, so two workers never send the same one. */
  const claim = (schoolId, quiet) => db.tx(async (q) => {
    const rows = await q(`SELECT m.id, m.school_id, m.kind, m.phone, m.email, m.body, m.vars, m.tried, m.attempts FROM messages m
      WHERE m.status='queued' AND m.next_try <= now() AND ${NOT_CANCELLED} AND NOT EXISTS (SELECT 1 FROM schools sc WHERE sc.id = m.school_id AND sc.suspended_at IS NOT NULL) ${schoolId ? "AND m.school_id=$1" : ""} ${quiet ? "AND m.kind IN ('receipt','urgent')" : ""}
      ORDER BY m.id LIMIT 1 FOR UPDATE SKIP LOCKED`, schoolId ? [schoolId] : []);
    if (!rows.length) return null;
    await q("UPDATE messages SET attempts = attempts + 1, next_try = now() + interval '5 minutes' WHERE id=$1", [rows[0].id]);
    let vars = {};
    try { vars = JSON.parse(rows[0].vars || "{}"); } catch { /* sent without details */ }
    return { ...rows[0], vars };
  });
  const finish = async (m, status, error) => {
    await db.query("UPDATE messages SET status=$1, error=$2 WHERE id=$3", [status, error, m.id]);
    return status;
  };

  /*
   * The limits are checked one message at a time, counting those being sent this moment as well as those already sent.
   * Without that, several workers would each see room under a limit and go over it together.
   */
  function gatekeeper() {
    const going = new Map();
    const count = (key) => going.get(key) || 0;
    const person = (m) => m.phone || m.email;
    let line = Promise.resolve();
    const check = async (m) => {
      if (m.attempts >= TRIES) return finish(m, "failed", "It did not get through after four tries.");
      if (m.phone && (await db.query("SELECT 1 FROM optouts WHERE phone=$1 AND school_id IN (0, $2)", [m.phone, m.school_id])).length) return finish(m, "skipped", "This number asked not to be messaged.");
      const [who, value] = m.phone ? ["phone=$2", m.phone] : ["phone='' AND email=$2", m.email];
      if (!ANYTIME.includes(m.kind) && (await sentToday(`${who} AND kind NOT IN ('receipt','urgent')`, [value])) + count(person(m)) >= PER_PERSON) {
        return finish(m, "skipped", "This person already had five messages today.");
      }
      if ((await sentToday("school_id=$2", [m.school_id])) + count(m.school_id) >= dailyLimit) {
        await db.query("UPDATE messages SET attempts = attempts - 1, next_try = now() + interval '1 hour', error=$1 WHERE id=$2", [`The daily limit of ${dailyLimit} messages was reached. It will go tomorrow.`, m.id]);
        return "limit";
      }
      // School247 pays for messages on its shared number, so each school has a monthly allowance of them.
      const set = await channels.forSchool(m.school_id);
      m.shared = channels.shared(set) && channels.route(m, set) === "whatsapp";
      if (m.shared) {
        const month = await usage.of(m.school_id);
        if (month.used + count(`shared:${m.school_id}`) >= month.allowance) { m.shared = false; m.over = true; }
      }
      going.set(m.school_id, count(m.school_id) + 1);
      if (m.shared) going.set(`shared:${m.school_id}`, count(`shared:${m.school_id}`) + 1);
      if (!ANYTIME.includes(m.kind)) going.set(person(m), count(person(m)) + 1);
      return "go";
    };
    return {
      admit(m) { const turn = line.then(() => check(m)); line = turn.catch(() => {}); return turn; },
      done(m) {
        going.set(m.school_id, count(m.school_id) - 1);
        if (m.shared) going.set(`shared:${m.school_id}`, count(`shared:${m.school_id}`) - 1);
        if (!ANYTIME.includes(m.kind)) going.set(person(m), count(person(m)) - 1);
      },
    };
  }

  async function sendOne(m, gate) {
    const verdict = await gate.admit(m);
    if (verdict !== "go") return verdict;
    try {
      const every = await channels.forSchool(m.school_id);
      // Over the allowance, the shared number is left out: the message goes by the school's own SMS or email, or waits for a tap.
      const set = m.over ? Object.fromEntries(Object.entries(every).filter(([kind]) => kind !== "whatsapp")) : every;
      const via = channels.route(m, set);
      if (!via && m.over) {
        await db.query("UPDATE messages SET status='ready', attempts=0, next_try=NULL, error=$1 WHERE id=$2", [OVER, m.id]);
        return "held";
      }
      if (!via) return finish(m, "failed", m.tried ? "Every channel that could reach this person refused the message." : "No connected channel can reach this person.");
      try {
        const { id } = await set[via].send(m);
        await db.query("UPDATE messages SET status='sent', sent_at=now(), channel=$1, provider_id=$2, billed=$3, error=NULL WHERE id=$4", [via, id || "", Boolean(m.shared && via === "whatsapp"), m.id]);
        return "sent";
      } catch (err) {
        const reason = String(err.message || "Sending failed.").slice(0, 300);
        if (err.retry) {
          if (m.attempts + 1 >= TRIES) return finish(m, "failed", reason);
          await db.query(`UPDATE messages SET next_try = now() + interval '${BACKOFF[m.attempts]} minutes', error=$1 WHERE id=$2`, [reason, m.id]);
          return "retry";
        }
        // Refused for good on this channel: move to the next one that can reach the person, at once.
        const tried = [m.tried, via].filter(Boolean).join(",");
        if (!channels.route({ ...m, tried }, set)) { await db.query("UPDATE messages SET tried=$1 WHERE id=$2", [tried, m.id]); return finish(m, "failed", reason); }
        await db.query("UPDATE messages SET tried=$1, attempts=0, next_try=now(), error=$2 WHERE id=$3", [tried, reason, m.id]);
        return "retry";
      }
    } finally {
      gate.done(m);
    }
  }

  /* Sends what is waiting, for one school or for all, until the queue is empty or the time is up. */
  async function drain({ schoolId, budget = 4000, limit = 500, anytime = false } = {}) {
    const tally = { sent: 0, failed: 0, skipped: 0, retry: 0, held: 0 };
    const { time } = clock();
    const quiet = !anytime && (time < opens || time >= closes);
    const gate = gatekeeper();
    const start = Date.now();
    let taken = 0;
    let stop = false;
    const touched = new Set();
    const worker = async () => {
      while (!stop && taken < limit && Date.now() - start < budget) {
        const m = await claim(schoolId, quiet);
        if (!m) return;
        taken++;
        const outcome = await sendOne(m, gate);
        if (outcome === "limit") stop = true;
        else { tally[outcome]++; touched.add(m.school_id); }
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, worker));
    // The Messages page of each school that had something sent or refused shows it without a reload.
    for (const id of touched) await live?.bump(id, false);
    return tally;
  }

  async function stats(schoolId) {
    const row = (await db.query(`SELECT
      count(*) FILTER (WHERE status='queued')::int AS queued,
      count(*) FILTER (WHERE status='ready')::int AS ready,
      count(*) FILTER (WHERE status='failed' AND created_at > now() - interval '7 days')::int AS failed,
      count(*) FILTER (WHERE status='sent' AND (sent_at AT TIME ZONE '${TZ}')::date = $2::date)::int AS sent,
      count(*) FILTER (WHERE status='sent' AND (sent_at AT TIME ZONE '${TZ}')::date = $2::date AND delivered_at IS NOT NULL)::int AS delivered,
      count(*) FILTER (WHERE status='sent' AND (sent_at AT TIME ZONE '${TZ}')::date = $2::date AND read_at IS NOT NULL)::int AS read
      FROM messages WHERE school_id=$1`, [schoolId, today()]))[0];
    const set = await channels.forSchool(schoolId);
    const connected = Object.keys(set);
    return { ...row, mode: connected.length ? "cloud" : "link", channels: connected, usage: channels.shared(set) ? await usage.of(schoolId) : null, hours: `${opens} to ${closes}`, dailyLimit, receipts: await channels.reports(schoolId) };
  }

  /* One delivery report from WhatsApp. A report for a message this app did not send changes nothing. */
  async function report(s, scope, params) {
    const id = String(s?.id || "");
    if (!id) return;
    const at = new Date((Number(s.timestamp) || Date.now() / 1000) * 1000);
    let rows = [];
    if (s.status === "delivered") rows = await db.query(`UPDATE messages SET delivered_at = COALESCE(delivered_at, $2) WHERE provider_id=$1 ${scope} RETURNING school_id`, [id, at, ...params]);
    else if (s.status === "read") rows = await db.query(`UPDATE messages SET read_at = COALESCE(read_at, $2), delivered_at = COALESCE(delivered_at, $2) WHERE provider_id=$1 ${scope} RETURNING school_id`, [id, at, ...params]);
    else if (s.status === "failed") {
      const e = s.errors?.[0] || {};
      rows = await db.query(`UPDATE messages SET status='failed', error=$2 WHERE provider_id=$1 AND delivered_at IS NULL ${scope} RETURNING school_id`, [id, String(e.error_data?.details || e.title || "WhatsApp could not deliver it.").slice(0, 300), ...params]);
    }
    // Delivered, read or failed: the school's Messages page shows it as it happens.
    for (const school of new Set(rows.map((r) => r.school_id))) await live?.bump(school, false);
  }
  /* A reply of STOP ends that school's messages to the number; START allows them again. School 0 is the number shared by every school. */
  async function reply(m, schoolId) {
    const phone = String(m?.from || "").replace(/\D/g, "");
    const word = String(m?.text?.body || "").trim().toUpperCase();
    if (!phone) return;
    if (STOP.has(word)) await db.query("INSERT INTO optouts (phone, school_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [phone, schoolId]);
    else if (START.has(word)) await db.query("DELETE FROM optouts WHERE phone=$1 AND school_id=$2", [phone, schoolId]);
  }
  /* Everything in one webhook call. With a school given, reports can only touch that school's messages. */
  async function events(body, schoolId) {
    const [scope, params] = schoolId ? ["AND school_id=$3", [schoolId]] : ["", []];
    for (const entry of body?.entry || []) {
      for (const change of entry?.changes || []) {
        const value = change?.value || {};
        // A school took School247 off its WhatsApp account: its connection here goes too.
        if (change?.field === "account_update" && value.event === "PARTNER_REMOVED") { await channels.partnerRemoved(value.waba_info?.waba_id); continue; }
        for (const s of value.statuses || []) await report(s, scope, params);
        if (value.messages?.length) {
          const school = schoolId ?? await channels.schoolOfPhone(value.metadata?.phone_number_id);
          for (const m of value.messages) await reply(m, school);
        }
      }
    }
  }

  function routes(app, api) {
    /* For a WhatsApp account set for the whole site. Meta checks the address once with a token, then posts every event signed with the app secret. */
    app.get("/api/whatsapp/webhook", (req, res) => {
      const token = env.WHATSAPP_VERIFY_TOKEN?.trim();
      if (!token || req.query["hub.mode"] !== "subscribe" || req.query["hub.verify_token"] !== token) return res.status(403).json({ error: "Not allowed." });
      res.type("text/plain").send(String(req.query["hub.challenge"] || ""));
    });
    app.post("/api/whatsapp/webhook", async (req, res) => {
      const secret = env.WHATSAPP_APP_SECRET?.trim() || env.META_APP_SECRET?.trim();
      const given = Buffer.from(req.get("x-hub-signature-256") || "");
      const wanted = Buffer.from(secret ? "sha256=" + createHmac("sha256", secret).update(req.raw || Buffer.alloc(0)).digest("hex") : "");
      if (!secret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw new ApiError(401, "Not allowed.");
      await events(req.body);
      res.json({ ok: true });
    });

    api.post("/messages/send-waiting", can("message"), async (req, res) => res.json(await drain({ schoolId: req.user.school_id, budget: 8000 })));
    api.post("/messages/:id/retry", can("message"), async (req, res) => {
      const rows = await db.query("UPDATE messages SET status='queued', attempts=0, tried='', next_try=now(), error=NULL WHERE id=$1 AND school_id=$2 AND status='failed' RETURNING id",
        [whole(req.params.id, "Message", { min: 1 }), req.user.school_id]);
      if (!rows.length) throw new ApiError(404, "Nothing to retry.");
      res.json(await drain({ schoolId: req.user.school_id }));
    });
    /* Sends one message to the signed-in person through the whole pipeline, to prove it works end to end. */
    api.post("/messages/test", can("message"), async (req, res) => {
      if (!(await auto(req.user.school_id))) throw bad("No channel is connected, so nothing can be sent from here yet.");
      const me = (await db.query("SELECT u.name, u.phone, u.email, s.name AS school FROM users u JOIN schools s ON s.id = u.school_id WHERE u.id=$1", [req.user.id]))[0];
      if (!channels.route({ kind: "nudge", phone: me.phone, email: me.email }, await channels.forSchool(req.user.school_id))) throw bad("Add your own phone number on the Staff page first, so the test has somewhere to go.");
      const body = `Test message from School247 for ${me.school}. Sending works.`;
      const m = (await db.query(`INSERT INTO messages (school_id, kind, recipient, phone, email, body, vars, status, approved_by) VALUES ($1,'nudge',$2,$3,$4,$5,$6,'ready',$7) RETURNING id`,
        [req.user.school_id, me.name, me.phone, me.email, body, JSON.stringify({ name: me.name, text: body, school: me.school }), req.user.id]))[0];
      await push([m]);
      await drain({ schoolId: req.user.school_id, anytime: true });
      res.json((await db.query("SELECT status, error, channel FROM messages WHERE id=$1", [m.id]))[0]);
    });
  }

  /* The school's allowance on the shared number, or null when it does not use the shared number. */
  const allowance = async (schoolId) => (channels.shared(await channels.forSchool(schoolId)) ? usage.of(schoolId) : null);

  return { push, drain, stats, routes, events, auto, allowance };
}
