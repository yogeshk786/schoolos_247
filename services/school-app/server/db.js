import { readFileSync, mkdirSync } from "node:fs";

/* Tables live in their own schema so that Supabase's public REST API cannot reach them. */
const SCHEMA = "school_app";

const TABLES = `
CREATE TABLE IF NOT EXISTS schools (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, lang TEXT NOT NULL DEFAULT 'en',
  phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', upi_id TEXT NOT NULL DEFAULT '',
  receipt_last INTEGER NOT NULL DEFAULT 1000);
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE, role TEXT NOT NULL CHECK (role IN ('owner','staff')), password_hash TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS students (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL, cls TEXT NOT NULL,
  parent TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', admission_no TEXT NOT NULL DEFAULT '',
  discount_percent INTEGER NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
  active BOOLEAN NOT NULL DEFAULT TRUE, share_token TEXT NOT NULL UNIQUE);
CREATE INDEX IF NOT EXISTS students_school ON students (school_id, cls);
CREATE TABLE IF NOT EXISTS fee_plans (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), cls TEXT NOT NULL, name TEXT NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly','quarterly','annual')), amount INTEGER NOT NULL CHECK (amount > 0),
  UNIQUE (school_id, cls, name));
CREATE TABLE IF NOT EXISTS dues (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER NOT NULL REFERENCES students(id),
  plan_id INTEGER REFERENCES fee_plans(id) ON DELETE SET NULL, key TEXT NOT NULL, title TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0), discount INTEGER NOT NULL DEFAULT 0, due_date TEXT NOT NULL,
  UNIQUE (student_id, key));
CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER NOT NULL REFERENCES students(id),
  receipt_no INTEGER NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), mode TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL, recorded_by INTEGER REFERENCES users(id), cancelled_reason TEXT, UNIQUE (school_id, receipt_no));
CREATE TABLE IF NOT EXISTS leads (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), child TEXT NOT NULL, cls TEXT NOT NULL,
  parent TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','visit','admitted','lost')), created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER REFERENCES students(id),
  lead_id INTEGER REFERENCES leads(id), kind TEXT NOT NULL, recipient TEXT NOT NULL, phone TEXT NOT NULL,
  body TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('ready','sent','failed')), error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), approved_by INTEGER REFERENCES users(id));
CREATE TABLE IF NOT EXISTS attendance (
  school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER NOT NULL REFERENCES students(id),
  date TEXT NOT NULL, present BOOLEAN NOT NULL, PRIMARY KEY (student_id, date));
`;

const TABLE_NAMES = ["schools", "users", "sessions", "students", "fee_plans", "dues", "payments", "leads", "messages", "attendance"];

/**
 * Returns { query(sql, params), tx(fn), close() } over PostgreSQL.
 * With no URL it uses PGlite, a PostgreSQL that runs inside this process, for local use and tests.
 */
export async function openDb({ url, dir, ca } = {}) {
  let db;
  if (url) {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({ connectionString: url, ...(ca ? { ssl: { ca: readFileSync(ca, "utf8") } } : {}) });
    pool.on("connect", (client) => client.query(`SET search_path TO ${SCHEMA}`));
    const run = (client) => async (sql, params) => (await client.query(sql, params)).rows;
    db = {
      query: run(pool),
      exec: (sql) => pool.query(sql),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const result = await fn(run(client));
          await client.query("COMMIT");
          return result;
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    if (dir) mkdirSync(dir, { recursive: true });
    const lite = new PGlite(dir);
    const run = (client) => async (sql, params) => (await client.query(sql, params)).rows;
    db = { query: run(lite), exec: (sql) => lite.exec(sql), tx: (fn) => lite.transaction((t) => fn(run(t))), close: () => lite.close() };
  }
  await db.exec(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}; SET search_path TO ${SCHEMA};`);
  await db.exec(TABLES);
  await db.exec(TABLE_NAMES.map((t) => `ALTER TABLE ${SCHEMA}.${t} ENABLE ROW LEVEL SECURITY;`).join("\n"));
  return db;
}
