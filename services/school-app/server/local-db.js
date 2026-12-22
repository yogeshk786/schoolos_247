import { mkdirSync, readFileSync } from "node:fs";
import { openPostgres, openEmbedded } from "./db.js";

/* For running the app on its own. With no URL it uses the embedded database. */
export async function openDb({ url, dir, ca } = {}) {
  if (url) {
    const { default: pg } = await import("pg");
    return openPostgres(pg, { url, ca: ca && readFileSync(ca, "utf8"), max: 10 });
  }
  const { PGlite } = await import("@electric-sql/pglite");
  if (dir) mkdirSync(dir, { recursive: true });
  return openEmbedded(new PGlite(dir));
}
