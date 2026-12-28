/* What happens each time a copy of the app starts on the server. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { openPostgres } from "../server/db.js";

/* Stands in for the real database driver, on the embedded database, and notes every statement sent while starting. */
function driver(lite, sent) {
  class Pool {
    async query(sql, params) {
      sent.push(sql);
      return params ? lite.query(sql, params) : (await lite.exec(sql)).at(-1);
    }
    async end() {}
  }
  return { Pool };
}
const url = "postgres://test@localhost/test";
const setups = (sent) => sent.filter((sql) => sql.includes("pg_advisory_xact_lock")).length;

test("the database is prepared once, and later copies of the app start without doing it again", async (t) => {
  const lite = new PGlite();
  t.after(() => lite.close());
  const sent = [];
  const first = await openPostgres(driver(lite, sent), { url });
  assert.equal(setups(sent), 1, "a new database is prepared");
  await first.query("INSERT INTO schools (name, slug) VALUES ('One', 'one')");

  sent.length = 0;
  const copies = await Promise.all(Array.from({ length: 6 }, () => openPostgres(driver(lite, sent), { url })));
  assert.equal(setups(sent), 0, "copies that start later do not repeat it");
  assert.equal(sent.length, 6, "each asks one short question");
  assert.equal((await copies[5].query("SELECT name FROM schools"))[0].name, "One");

  // An older version of the app may have been put back in between. Its mark is not ours, so the steps run again.
  await lite.exec("UPDATE school_app.setup_done SET stamp = 'another version'");
  sent.length = 0;
  await openPostgres(driver(lite, sent), { url });
  assert.equal(setups(sent), 1);

  // A database from before the mark existed, like the live one today.
  await lite.exec("DROP TABLE school_app.setup_done");
  sent.length = 0;
  const upgraded = await openPostgres(driver(lite, sent), { url });
  assert.equal(setups(sent), 1);
  assert.equal((await upgraded.query("SELECT count(*)::int AS n FROM schools"))[0].n, 1, "what was there is kept");
});

test("a database that cannot be reached is an error, not a new database", async () => {
  class Pool { async query() { throw Object.assign(new Error("too many connections"), { code: "53300" }); } }
  await assert.rejects(openPostgres({ Pool }, { url }), /too many connections/);
});
