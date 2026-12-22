import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { today, addDays } from "./dates.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, cls TEXT NOT NULL, parent TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '', fee INTEGER NOT NULL CHECK (fee > 0), due TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS payments (
  no INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount > 0), mode TEXT NOT NULL, date TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS attendance (
  date TEXT NOT NULL, student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  present INTEGER NOT NULL, PRIMARY KEY (date, student_id));
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY, child TEXT NOT NULL, cls TEXT NOT NULL, parent TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, stage INTEGER NOT NULL DEFAULT 0, date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL, body TEXT NOT NULL, sent_at TEXT NOT NULL);
`;

export function openDb(path) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'school'").get()) seed(db);
  return db;
}

export function transaction(db, fn) {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function clear(db) {
  for (const t of ["messages", "attendance", "payments", "students", "leads", "settings"]) db.exec(`DELETE FROM ${t}`);
}

/* All names and numbers below are sample data. */
export function seed(db) {
  const names = [["Aarav Sharma","5","Rakesh Sharma"],["Diya Patel","5","Nilesh Patel"],["Vivaan Joshi","5","Meena Joshi"],["Anaya Verma","5","Sunil Verma"],["Kabir Khan","6","Imran Khan"],["Isha Gupta","6","Pooja Gupta"],["Rohan Mehta","6","Amit Mehta"],["Saanvi Rao","6","Kiran Rao"],["Arjun Singh","7","Harpreet Singh"],["Myra Desai","7","Jignesh Desai"],["Reyansh Nair","7","Suresh Nair"],["Kiara Shah","7","Hetal Shah"]];
  const fees = { 5: 18000, 6: 19500, 7: 21000 };
  const share = [1, 0.5, 0, 1, 0.5, 0, 0.5, 1, 1, 1, 0.5, 1];
  const dueIn = [-42, -42, -42, -42, -12, -12, -12, -12, 6, 6, 6, 6];
  const set = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
  set.run("school", "Demo Public School");
  set.run("lang", "en");
  const student = db.prepare("INSERT INTO students (id, name, cls, parent, phone, fee, due) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const payment = db.prepare("INSERT INTO payments (no, student_id, amount, mode, date) VALUES (?, ?, ?, ?, ?)");
  let receipt = 1001;
  names.forEach(([name, cls, parent], i) => {
    const fee = fees[cls];
    student.run(i + 1, name, cls, parent, "98XXXXXX" + String(i + 1).padStart(2, "0"), fee, addDays(today(), dueIn[i]));
    if (share[i]) payment.run(receipt++, i + 1, fee * share[i], ["UPI", "Cash", "Cheque"][i % 3], addDays(today(), -50 + i));
  });
  const lead = db.prepare("INSERT INTO leads (child, cls, parent, phone, source, stage, date) VALUES (?, ?, ?, ?, ?, ?, ?)");
  lead.run("Neel Trivedi", "5", "Bhavna Trivedi", "97XXXXXX11", "Website form", 0, today());
  lead.run("Zara Ali", "6", "Farhan Ali", "97XXXXXX12", "Walk-in", 0, addDays(today(), -2));
  lead.run("Dev Kulkarni", "7", "Smita Kulkarni", "97XXXXXX13", "Parent referral", 1, addDays(today(), -6));
  lead.run("Tara Iyer", "5", "Ramesh Iyer", "97XXXXXX14", "Phone call", 2, addDays(today(), -9));
}
