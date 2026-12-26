/*
 * The sending pipeline. A message is written, queued, sent, and then confirmed by WhatsApp:
 *   ready   - waits for a person to tap it (no WhatsApp Business connected)
 *   queued  - waits for the worker below
 *   sent    - accepted by WhatsApp; delivered_at and read_at arrive later by webhook
 *   failed  - WhatsApp refused it, or four tries did not get through
 *   skipped - not sent on purpose: the number opted out, or had too many messages today
 * Nothing but receipts goes out at night, and each school has a daily limit.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { ApiError, bad, clock, today, whole } from "./util.js";
import { can } from "./access.js";

const TRIES = 4;
const BACKOFF = [1, 5, 30]; // minutes to wait before the 2nd, 3rd and 4th try
const PER_PHONE = 5; // messages a day to one number, receipts aside
const WORKERS = 3;
const STOP = new Set(["STOP", "UNSUBSCRIBE", "बंद", "बंद करें", "बंद करो"]);
const START = new Set(["START", "SUBSCRIBE", "शुरू"]);
const TZ = process.env.SCHOOL_TZ || "Asia/Kolkata";

/* A receipt still waiting to go out must not be sent once its payment is cancelled. The number is matched as the templates write it. */
export const NOT_CANCELLED = `NOT (m.kind='receipt' AND m.status<>'sent' AND EXISTS (SELECT 1 FROM payments p WHERE p.school_id=m.school_id AND p.student_id=m.student_id
  AND p.cancelled_reason IS NOT NULL AND (strpos(m.body, 'no. ' || p.receipt_no || '.') > 0 OR strpos(m.body, 'नं. ' || p.receipt_no || '।') > 0)))`;

export function createOutbox({ db, sender, env }) {
  const cloud = sender.mode === "cloud";
  const dailyLimit = Number(env.WHATSAPP_DAILY_LIMIT) || 1000;
  const [opens, closes] = (env.WHATSAPP_SEND_HOURS || "08:00-20:00").split("-");
  const sentToday = (where, params) => db.query(`SELECT count(*)::int AS n FROM messages WHERE status='sent' AND (sent_at AT TIME ZONE '${TZ}')::date = $1::date AND ${where}`, [today(), ...params]).then((r) => r[0].n);

  /* Hands freshly written messages to the queue. Without WhatsApp Business they stay 'ready' for a tap. */
  async function push(messages) {
    if (!cloud || !messages.length) return;
    await db.query("UPDATE messages SET status='queued', next_try=now() WHERE id = ANY($1::int[]) AND status='ready'", [messages.map((m) => m.id)]);
  }

  /* Takes one message off the queue and holds it for five minutes, so two workers never send the same one. */
  const claim = (schoolId, quiet) => db.tx(async (q) => {
    const rows = await q(`SELECT m.id, m.school_id, m.kind, m.phone, m.body, m.attempts FROM messages m
      WHERE m.status='queued' AND m.next_try <= now() AND ${NOT_CANCELLED} ${schoolId ? "AND m.school_id=$1" : ""} ${quiet ? "AND m.kind='receipt'" : ""}
      ORDER BY m.id LIMIT 1 FOR UPDATE SKIP LOCKED`, schoolId ? [schoolId] : []);
    if (!rows.length) return null;
    await q("UPDATE messages SET attempts = attempts + 1, next_try = now() + interval '5 minutes' WHERE id=$1", [rows[0].id]);
    return rows[0];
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
    let line = Promise.resolve();
    const check = async (m) => {
      if (m.attempts >= TRIES) return finish(m, "failed", "It did not get through after four tries.");
      if ((await db.query("SELECT 1 FROM optouts WHERE phone=$1", [m.phone])).length) return finish(m, "skipped", "This number asked not to be messaged.");
      if (m.kind !== "receipt" && (await sentToday("phone=$2 AND kind <> 'receipt'", [m.phone])) + count(m.phone) >= PER_PHONE) return finish(m, "skipped", "This number already had five messages today.");
      if ((await sentToday("school_id=$2", [m.school_id])) + count(m.school_id) >= dailyLimit) {
        await db.query("UPDATE messages SET attempts = attempts - 1, next_try = now() + interval '1 hour', error=$1 WHERE id=$2", [`The daily limit of ${dailyLimit} messages was reached. It will go tomorrow.`, m.id]);
        return "limit";
      }
      going.set(m.school_id, count(m.school_id) + 1);
      if (m.kind !== "receipt") going.set(m.phone, count(m.phone) + 1);
      return "go";
    };
    return {
      admit(m) { const turn = line.then(() => check(m)); line = turn.catch(() => {}); return turn; },
      done(m) { going.set(m.school_id, count(m.school_id) - 1); if (m.kind !== "receipt") going.set(m.phone, count(m.phone) - 1); },
    };
  }

  async function sendOne(m, gate) {
    const verdict = await gate.admit(m);
    if (verdict !== "go") return verdict;
    try {
      const { id } = await sender.send(m);
      await db.query("UPDATE messages SET status='sent', sent_at=now(), provider_id=$1, error=NULL WHERE id=$2", [id || "", m.id]);
      return "sent";
    } catch (err) {
      const reason = String(err.message || "Sending failed.").slice(0, 300);
      if (!err.retry || m.attempts + 1 >= TRIES) return finish(m, "failed", reason);
      await db.query(`UPDATE messages SET next_try = now() + interval '${BACKOFF[m.attempts]} minutes', error=$1 WHERE id=$2`, [reason, m.id]);
      return "retry";
    } finally {
      gate.done(m);
    }
  }

  /* Sends what is waiting, for one school or for all, until the queue is empty or the time is up. */
  async function drain({ schoolId, budget = 4000, limit = 500, anytime = false } = {}) {
    const tally = { sent: 0, failed: 0, skipped: 0, retry: 0 };
    if (!cloud) return tally;
    const { time } = clock();
    const quiet = !anytime && (time < opens || time >= closes);
    const start = Date.now();
    const gate = gatekeeper();
    let taken = 0;
    let stop = false;
    const worker = async () => {
      while (!stop && taken < limit && Date.now() - start < budget) {
        const m = await claim(schoolId, quiet);
        if (!m) return;
        taken++;
        const outcome = await sendOne(m, gate);
        if (outcome === "limit") stop = true;
        else tally[outcome]++;
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, worker));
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
    return { ...row, mode: sender.mode, hours: `${opens} to ${closes}`, dailyLimit, receipts: Boolean(env.WHATSAPP_APP_SECRET?.trim() && env.WHATSAPP_VERIFY_TOKEN?.trim()) };
  }

  /* One delivery report from WhatsApp. A report for a message this app did not send changes nothing. */
  async function report(s) {
    const id = String(s?.id || "");
    if (!id) return;
    const at = new Date((Number(s.timestamp) || Date.now() / 1000) * 1000);
    if (s.status === "delivered") await db.query("UPDATE messages SET delivered_at = COALESCE(delivered_at, $2) WHERE provider_id=$1", [id, at]);
    else if (s.status === "read") await db.query("UPDATE messages SET read_at = COALESCE(read_at, $2), delivered_at = COALESCE(delivered_at, $2) WHERE provider_id=$1", [id, at]);
    else if (s.status === "failed") {
      const e = s.errors?.[0] || {};
      await db.query("UPDATE messages SET status='failed', error=$2 WHERE provider_id=$1 AND delivered_at IS NULL", [id, String(e.error_data?.details || e.title || "WhatsApp could not deliver it.").slice(0, 300)]);
    }
  }
  /* A reply of STOP ends messages to that number; START allows them again. */
  async function reply(m) {
    const phone = String(m?.from || "").replace(/\D/g, "");
    const word = String(m?.text?.body || "").trim().toUpperCase();
    if (!phone) return;
    if (STOP.has(word)) await db.query("INSERT INTO optouts (phone) VALUES ($1) ON CONFLICT DO NOTHING", [phone]);
    else if (START.has(word)) await db.query("DELETE FROM optouts WHERE phone=$1", [phone]);
  }

  function routes(app, api) {
    /* Meta checks the address once with a token, then posts every event signed with the app secret. */
    app.get("/api/whatsapp/webhook", (req, res) => {
      const token = env.WHATSAPP_VERIFY_TOKEN?.trim();
      if (!token || req.query["hub.mode"] !== "subscribe" || req.query["hub.verify_token"] !== token) return res.status(403).json({ error: "Not allowed." });
      res.type("text/plain").send(String(req.query["hub.challenge"] || ""));
    });
    app.post("/api/whatsapp/webhook", async (req, res) => {
      const secret = env.WHATSAPP_APP_SECRET?.trim();
      const given = Buffer.from(req.get("x-hub-signature-256") || "");
      const wanted = Buffer.from(secret ? "sha256=" + createHmac("sha256", secret).update(req.raw || Buffer.alloc(0)).digest("hex") : "");
      if (!secret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw new ApiError(401, "Not allowed.");
      for (const entry of req.body?.entry || []) {
        for (const change of entry?.changes || []) {
          for (const s of change?.value?.statuses || []) await report(s);
          for (const m of change?.value?.messages || []) await reply(m);
        }
      }
      res.json({ ok: true });
    });

    api.post("/messages/send-waiting", can("message"), async (req, res) => res.json(await drain({ schoolId: req.user.school_id, budget: 8000 })));
    api.post("/messages/:id/retry", can("message"), async (req, res) => {
      const rows = await db.query("UPDATE messages SET status='queued', attempts=0, next_try=now(), error=NULL WHERE id=$1 AND school_id=$2 AND status='failed' RETURNING id",
        [whole(req.params.id, "Message", { min: 1 }), req.user.school_id]);
      if (!rows.length) throw new ApiError(404, "Nothing to retry.");
      res.json(await drain({ schoolId: req.user.school_id }));
    });
    /* Sends one message to the signed-in person's own number, to prove the connection works end to end. */
    api.post("/messages/test", can("message"), async (req, res) => {
      if (!cloud) throw bad("WhatsApp Business is not connected, so nothing can be sent from here yet.");
      const me = (await db.query("SELECT u.name, u.phone, s.name AS school FROM users u JOIN schools s ON s.id = u.school_id WHERE u.id=$1", [req.user.id]))[0];
      if (!me.phone) throw bad("Add your own WhatsApp number in Settings first.");
      const m = (await db.query(`INSERT INTO messages (school_id, kind, recipient, phone, body, status, approved_by) VALUES ($1,'nudge',$2,$3,$4,'ready',$5) RETURNING id`,
        [req.user.school_id, me.name, me.phone, `Test message from School247 for ${me.school}. Sending works.`, req.user.id]))[0];
      await push([m]);
      await drain({ schoolId: req.user.school_id, anytime: true });
      res.json((await db.query("SELECT status, error FROM messages WHERE id=$1", [m.id]))[0]);
    });
  }

  return { push, drain, stats, routes };
}
