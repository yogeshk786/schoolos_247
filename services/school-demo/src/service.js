import { transaction, clear, seed } from "./db.js";
import { today, addDays, isDate, clock } from "./dates.js";
import { templates, rupees } from "./messages.js";

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (message) => new ApiError(400, message);

function text(value, label, { max = 80, required = true } = {}) {
  const v = typeof value === "string" ? value.trim() : "";
  if (required && !v) throw bad(`${label} is required.`);
  if (v.length > max) throw bad(`${label} is too long.`);
  return v;
}

export function createService(db) {
  const setting = (key) => db.prepare("SELECT value FROM settings WHERE key = ?").get(key).value;
  const setSetting = db.prepare("UPDATE settings SET value = ? WHERE key = ?");

  function students() {
    const payments = db.prepare("SELECT no, student_id, amount, mode, date, ref FROM payments ORDER BY no").all();
    return db.prepare("SELECT * FROM students ORDER BY id").all().map((s) => {
      const own = payments.filter((p) => p.student_id === s.id);
      const paid = own.reduce((sum, p) => sum + p.amount, 0);
      const daysLate = Math.round((Date.parse(today()) - Date.parse(s.due)) / 864e5);
      return { ...s, payments: own, paid, balance: s.fee - paid, daysLate };
    });
  }
  const student = (id) => {
    const found = students().find((s) => s.id === Number(id));
    if (!found) throw new ApiError(404, "Student not found.");
    return found;
  };
  const lead = (id) => {
    const found = db.prepare("SELECT * FROM leads WHERE id = ?").get(Number(id));
    if (!found) throw new ApiError(404, "Enquiry not found.");
    return found;
  };
  const record = (recipient, body, studentId = null) =>
    db.prepare("INSERT INTO messages (student_id, recipient, body, sent_at) VALUES (?, ?, ?, ?)").run(studentId, recipient, body, clock());

  /* Drafts are only previews. Nothing is recorded as sent until the owner approves. */
  function draft(type, ids) {
    const school = setting("school");
    const lang = setting("lang");
    if (type === "enquiry") {
      return ids.map(lead).map((l) => ({ id: l.id, to: l.parent, recipient: l.parent, studentId: null, body: templates.enquiry(school, lang, l) }));
    }
    if (type === "reminder") {
      return ids.map(student).filter((s) => s.balance > 0).map((s) => ({
        id: s.id, to: `${s.parent} (${s.name}) · ${rupees(s.balance)}`, recipient: s.parent, studentId: s.id,
        body: templates.reminder(school, lang, s),
      }));
    }
    if (type === "absent") {
      const absent = db.prepare("SELECT student_id FROM attendance WHERE date = ? AND present = 0").all(today()).map((r) => r.student_id);
      return ids.map(student).filter((s) => absent.includes(s.id)).map((s) => ({
        id: s.id, to: `${s.parent} (${s.name})`, recipient: s.parent, studentId: s.id,
        body: templates.absent(school, lang, s, today()),
      }));
    }
    throw bad("Unknown message type.");
  }

  function idList(value) {
    if (!Array.isArray(value) || !value.length || value.length > 2000 || !value.every(Number.isInteger)) {
      throw bad("ids must be a list of numbers.");
    }
    return [...new Set(value)];
  }

  return {
    state() {
      const attendance = {};
      for (const r of db.prepare("SELECT student_id, present FROM attendance WHERE date = ?").all(today())) {
        attendance[r.student_id] = Boolean(r.present);
      }
      return {
        school: setting("school"), lang: setting("lang"), today: today(), attendance,
        students: students(),
        leads: db.prepare("SELECT * FROM leads ORDER BY id").all(),
        messages: db.prepare("SELECT id, student_id, recipient, body, sent_at FROM messages ORDER BY id").all(),
      };
    },

    updateSchool({ name, lang }) {
      const school = text(name, "School name");
      if (!["en", "hi"].includes(lang)) throw bad("Language must be en or hi.");
      setSetting.run(school, "school");
      setSetting.run(lang, "lang");
    },

    previewMessages({ type, ids }) {
      return { drafts: draft(type, idList(ids)) };
    },

    sendMessages({ type, ids }) {
      const drafts = draft(type, idList(ids));
      transaction(db, () => drafts.forEach((d) => record(d.recipient, d.body, d.studentId)));
      return { sent: drafts.length };
    },

    recordPayment(studentId, { amount, mode, ref }) {
      return transaction(db, () => {
        const s = student(studentId);
        if (!Number.isInteger(amount) || amount <= 0 || amount > s.balance) {
          throw bad(`Enter a whole amount up to ${rupees(s.balance)}.`);
        }
        if (!["UPI", "Cash", "Cheque"].includes(mode)) throw bad("Mode must be UPI, Cash or Cheque.");
        const reference = text(ref, "Reference", { required: false });
        const no = db.prepare("SELECT COALESCE(MAX(no), 1000) + 1 AS no FROM payments").get().no;
        db.prepare("INSERT INTO payments (no, student_id, amount, mode, date, ref) VALUES (?, ?, ?, ?, ?, ?)")
          .run(no, s.id, amount, mode, today(), reference);
        const after = student(s.id);
        record(after.parent, templates.receipt(setting("school"), setting("lang"), after, { no, amount, mode }), after.id);
        return { receiptNo: no };
      });
    },

    saveAttendance({ cls, records }) {
      const inClass = students().filter((s) => s.cls === String(cls));
      if (!inClass.length) throw bad("No students in that class.");
      if (!records || inClass.some((s) => typeof records[s.id] !== "boolean")) {
        throw bad("Mark every student in the class.");
      }
      const put = db.prepare(
        "INSERT INTO attendance (date, student_id, present) VALUES (?, ?, ?) ON CONFLICT (date, student_id) DO UPDATE SET present = excluded.present");
      transaction(db, () => inClass.forEach((s) => put.run(today(), s.id, records[s.id] ? 1 : 0)));
      return { absent: inClass.filter((s) => !records[s.id]).map((s) => s.id) };
    },

    addLead({ child, cls, parent, phone, source }) {
      db.prepare("INSERT INTO leads (child, cls, parent, phone, source, date) VALUES (?, ?, ?, ?, ?, ?)").run(
        text(child, "Child's name"), text(cls, "Class", { max: 12 }), text(parent, "Parent's name"),
        text(phone, "Phone", { required: false, max: 20 }), text(source, "Source", { max: 40 }), today());
    },

    advanceLead(id) {
      return transaction(db, () => {
        const l = lead(id);
        if (l.stage >= 3) throw new ApiError(409, "This child is already admitted.");
        db.prepare("UPDATE leads SET stage = stage + 1 WHERE id = ?").run(l.id);
        if (l.stage + 1 < 3) return { admitted: false };
        const same = db.prepare("SELECT fee FROM students WHERE cls = ? LIMIT 1").get(l.cls);
        db.prepare("INSERT INTO students (name, cls, parent, phone, fee, due) VALUES (?, ?, ?, ?, ?, ?)")
          .run(l.child, l.cls, l.parent, l.phone, same?.fee ?? 18000, addDays(today(), 15));
        return { admitted: true };
      });
    },

    importStudents({ rows }) {
      if (typeof rows !== "string") throw bad("Paste at least one row.");
      const parsed = [];
      const wrong = [];
      rows.split("\n").map((r) => r.trim()).filter(Boolean).forEach((line, i) => {
        const c = line.split(line.includes("\t") ? "\t" : ",").map((x) => x.trim());
        if (i === 0 && /name/i.test(c[0]) && Number.isNaN(Number(c[4]))) return;
        const [name, cls = "", parent, phone = "", feeText, paidText, dueText] = c;
        const fee = Number(feeText);
        const paid = Number(paidText || 0);
        const due = dueText || today();
        const ok = name && cls && parent && Number.isInteger(fee) && fee > 0 &&
          Number.isInteger(paid) && paid >= 0 && paid <= fee && isDate(due);
        if (ok) parsed.push({ name, cls: cls.replace(/^class\s*/i, ""), parent, phone, fee, paid, due });
        else wrong.push(i + 1);
      });
      if (wrong.length) throw bad(`Check row(s) ${wrong.join(", ")}. Nothing was imported.`);
      if (!parsed.length) throw bad("Paste at least one row.");
      if (parsed.length > 2000) throw bad("Import at most 2000 students.");
      transaction(db, () => {
        for (const t of ["messages", "attendance", "payments", "students"]) db.exec(`DELETE FROM ${t}`);
        const add = db.prepare("INSERT INTO students (name, cls, parent, phone, fee, due) VALUES (?, ?, ?, ?, ?, ?)");
        const pay = db.prepare("INSERT INTO payments (no, student_id, amount, mode, date) VALUES (?, ?, ?, 'Earlier', ?)");
        let receipt = 1001;
        for (const s of parsed) {
          const { lastInsertRowid } = add.run(s.name, s.cls, s.parent, s.phone, s.fee, s.due);
          if (s.paid) pay.run(receipt++, lastInsertRowid, s.paid, today());
        }
      });
      return { imported: parsed.length };
    },

    reset() {
      transaction(db, () => {
        clear(db);
        seed(db);
      });
    },
  };
}
