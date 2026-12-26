/*
 * Runs the School247 app (services/school-app) inside the website, at /api/portal/*.
 * It uses the website's Supabase database, in its own "school_app" schema.
 */
import pg from "pg";
import { openPostgres } from "../../../../services/school-app/server/db.js";
import { createApp } from "../../../../services/school-app/server/app.js";
import { createSender } from "../../../../services/school-app/server/whatsapp.js";

// A minute, so the morning timer can run every school's automations and send what they wrote.
export const config = { api: { bodyParser: false, externalResolver: true }, maxDuration: 60 };

/* The password can be given on its own, so nobody has to edit it into the connection string. */
function connectionString() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is not set");
  const password = process.env.DATABASE_PASSWORD?.trim();
  if (!password) return url;
  const parsed = new URL(url);
  parsed.password = encodeURIComponent(password); // symbols such as @ and # are safe this way
  return parsed.toString();
}

let starting;
async function start() {
  const url = connectionString();
  const db = await openPostgres(pg, { url, ca: process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n") });
  const env = { TRUST_PROXY: process.env.VERCEL ? "1" : "0", ...process.env };
  return createApp({ db, env, sender: createSender(env) });
}

export default async function handler(req, res) {
  let app;
  try {
    app = await (starting ??= start());
  } catch (err) {
    starting = undefined; // try again on the next request
    console.error("School247 app could not start:", err.message);
    return res.status(503).json({ error: "The school app is not set up yet." });
  }
  req.url = req.url.replace(/^\/api\/portal\/health/, "/health").replace(/^\/api\/portal/, "/api");
  return app(req, res);
}
