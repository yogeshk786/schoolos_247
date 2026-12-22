import { fileURLToPath } from "node:url";
import { openDb } from "./local-db.js";
import { createApp } from "./app.js";
import { createSender } from "./whatsapp.js";

const env = process.env;
if (env.NODE_ENV === "production" && !env.DATABASE_URL) {
  console.error("Set DATABASE_URL to a PostgreSQL database before running in production.");
  process.exit(1);
}
const db = await openDb({ url: env.DATABASE_URL, ca: env.DATABASE_SSL_CA, dir: env.DATA_DIR || fileURLToPath(new URL("../data/pg", import.meta.url)) });
const host = env.HOST || "127.0.0.1";
const port = Number(env.PORT || 4300);
const server = createApp({ db, sender: createSender(env), distDir: fileURLToPath(new URL("../web/dist", import.meta.url)) }).listen(port, host, () => console.log(`School247 on http://${host}:${port}`));
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close(async () => { await db.close(); process.exit(0); }));
