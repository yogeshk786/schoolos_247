import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/local-db.js";
import { createApp } from "../server/app.js";
import { findClass, forAnyone } from "../server/info.js";
import { today } from "../server/util.js";

const plus = (days) => new Date(Date.parse(today() + "T00:00:00Z") + days * 864e5).toISOString().slice(0, 10);

/* Stands in for Claude: records what it was sent and gives a fixed answer. */
const fake = () => { const self = { sent: [], reply: { stop_reason: "end_turn", content: [{ type: "text", text: "On Monday." }] } }; self.create = async (p) => { self.sent.push(structuredClone(p)); if (self.fail) throw new Error("down"); return self.reply; }; return self; };

async function start(t, assistant, env = {}) {
  const db = await openDb();
  const server = createApp({ db, env, assistant }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => { server.close(); await db.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const client = () => {
    let cookie = "";
    return async (path, body, method = body ? "POST" : "GET", headers = {}) => {
      const res = await fetch(base + path, { method, headers: { cookie, "Content-Type": "application/json", ...headers }, body: body && JSON.stringify(body) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: res.status, body: await res.json() };
    };
  };
  const school = async (name) => { const o = client(); await o("/signup", { school: name, name: "Owner", email: `${name.toLowerCase().replace(/\W/g, "")}@example.test`, password: "test-password-1" }); return o; };
  const parentOf = async (owner, student) => {
    const id = (await owner("/students", student)).body.id;
    const g = (await owner(`/students/${id}`)).body.guardians[0];
    await owner(`/students/${id}/guardians/${g.id}/verify`, {});
    const { code } = (await owner(`/students/${id}/guardians/${g.id}/invite`, {})).body;
    const p = client();
    assert.equal((await p("/parent/activate", { phone: student.phone, code, password: "test-parent-1" })).status, 200);
    return { p, id };
  };
  const exam = async (owner, name, cls, section, papers) => {
    const made = await owner("/exams", { name, date: plus(10), subjects: papers.map((x) => `${x.subject}:100`).join(", "), classes: [{ cls, section }] });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const { id } = (await owner("/exams")).body.find((e) => e.name === name);
    if (papers.some((x) => x.date)) { const r = await owner(`/exams/${id}/schedule`, { papers, all: false }, "PUT"); assert.equal(r.status, 200, JSON.stringify(r.body)); }
    return id;
  };
  return { db, client, school, parentOf, exam };
}

test("the calendar: added, changed, cancelled, and shown only to the classes it is for", async (t) => {
  const { school, parentOf, client } = await start(t, null);
  const owner = await school("Calendar School");
  const five = await parentOf(owner, { name: "Ravi Kumar", cls: "5", section: "A", parent: "Suresh Kumar", phone: "9000000001" });
  const six = await parentOf(owner, { name: "Meena Shah", cls: "6", section: "B", parent: "Asha Shah", phone: "9000000002" });
  const add = (b) => owner("/events", b);
  assert.equal((await add({ title: "Sports Day", kind: "Sports", starts_on: plus(5), start_time: "09:00", end_time: "12:00", place: "School ground" })).status, 200);
  const trip = (await add({ title: "Zoo trip", kind: "Trip", starts_on: plus(8), ends_on: plus(9), audience: "5-A" })).body.id;

  for (const [wrong, why] of [[{ title: "", starts_on: plus(1) }, /required/], [{ title: "X", starts_on: plus(-1) }, /passed/], [{ title: "X", starts_on: plus(3), ends_on: plus(2) }, /before the first/],
    [{ title: "X", starts_on: plus(1), start_time: "25:00" }, /09:30/], [{ title: "X", starts_on: plus(1), start_time: "10:00", end_time: "09:00" }, /after the start/], [{ title: "X", starts_on: plus(1), end_time: "09:00" }, /start time too/],
    [{ title: "X", starts_on: plus(1), audience: "11-Z" }, /No student/], [{ title: "X", starts_on: plus(1), kind: "Party" }, /one of/]]) {
    const r = await add(wrong);
    assert.equal(r.status, 400, JSON.stringify(wrong));
    assert.match(r.body.error, why);
  }
  const seen = async ({ p, id }) => (await p(`/parent/children/${id}`)).body.events.map((e) => e.title);
  assert.deepEqual([await seen(five), await seen(six)], [["Sports Day", "Zoo trip"], ["Sports Day"]]);
  const alerts = async ({ p }) => (await p("/parent/me")).body.notifications.map((n) => n.title);
  assert.equal((await alerts(six)).length, 1);
  assert.match((await alerts(five))[0], /^Trip: Zoo trip, \w{3} \d+ \w+ \d{4} to /);

  // A corrected spelling tells nobody; a new date does.
  const sports = (await owner("/events")).body[0];
  await owner(`/events/${sports.id}`, { ...sports, title: "Annual Sports Day" }, "PUT");
  assert.equal((await alerts(six)).length, 1);
  await owner(`/events/${sports.id}`, { ...sports, title: "Annual Sports Day", starts_on: plus(6), ends_on: plus(6) }, "PUT");
  assert.match((await alerts(six))[0], /^Changed: Annual Sports Day/);
  await owner(`/events/${trip}/cancel`, {});
  assert.match((await alerts(five))[0], /^Cancelled: Zoo trip/);
  assert.deepEqual(await seen(five), ["Annual Sports Day"]);
  assert.equal((await owner(`/events/${trip}/cancel`, {})).status, 404, "cancelling twice does nothing");

  // Teachers can look and not change; another school sees nothing and reaches nothing.
  await owner("/users", { name: "T", email: "caltea@example.test", role: "teacher", classes: "5-A", password: "test-password-2" });
  const teacher = client();
  await teacher("/login", { email: "caltea@example.test", password: "test-password-2" });
  assert.equal((await teacher("/events")).body.length, 1);
  assert.equal((await teacher("/events", { title: "X", starts_on: plus(1) })).status, 403);
  assert.equal((await teacher("/info")).status, 403);
  const other = await school("Other School");
  assert.deepEqual((await other("/events")).body, []);
  assert.equal((await other(`/events/${sports.id}`, { ...sports }, "PUT")).status, 404);
  assert.equal((await other(`/events/${sports.id}/cancel`, {})).status, 404);
});

test("the assistant is told exam dates and events, for the child's class, and nothing about any person", async (t) => {
  const ai = fake();
  const { school, parentOf, exam } = await start(t, ai);
  const owner = await school("Info School");
  const other = await school("Secret School");
  await other("/events", { title: "Hidden Fair", starts_on: plus(3) });
  const { p, id } = await parentOf(owner, { name: "Ravi Kumar", cls: "5", section: "A", parent: "Suresh Kumar", phone: "9000000001" });
  await owner(`/students/${id}/charges`, { title: "Books", amount: 4321, due_date: "2020-01-01" });
  await exam(owner, "Half-Yearly", "5", "A", [{ subject: "Maths", date: plus(10), start: "09:00", end: "12:00" }, { subject: "English", date: plus(12), start: "", end: "" }]);
  await exam(owner, "Class Eight Exam", "8", "", [{ subject: "Physics", date: plus(11), start: "", end: "" }]);
  await exam(owner, "Secret Unit Test", "5", "A", [{ subject: "Hindi" }]);
  await owner("/events", { title: "Annual Day", starts_on: plus(20), start_time: "17:30", place: "Main hall", details: "Parents are welcome." });
  await owner("/events", { title: "Class Eight Trip", kind: "Trip", starts_on: plus(21), audience: "" });

  const ask = (body) => p(`/parent/children/${id}/info`, body);
  assert.equal((await p("/parent/me")).body.assistant, false, "off until the school switches it on");
  assert.equal((await ask({ question: "When is maths?" })).status, 403);
  assert.equal((await owner("/info", { parents: "yes" }, "PUT")).status, 400);
  await owner("/info", { parents: true }, "PUT");
  assert.equal((await p("/parent/me")).body.assistant, true);

  assert.deepEqual((await ask({ question: "When is maths?" })).body, { answer: "On Monday." });
  const sent = ai.sent[0];
  assert.equal(sent.tools, undefined, "it has no tools");
  assert.match(sent.system, /call 112 now/);
  assert.match(sent.system, /You are an AI and you do not hide it/);
  assert.match(sent.system, /Half-Yearly, Class 5-A: Maths on \w{3} \d+ \w+ \d{4}, 9:00 am to 12:00 pm \(in 10 days\); English on/);
  assert.match(sent.system, /Annual Day \(Event\): \w{3} \d+ \w+ \d{4}, 5:30 pm \(in 20 days\), at Main hall, for everyone\. Parents are welcome\./);
  assert.match(sent.system, /Class 5-A/);
  for (const secret of ["Class Eight Exam", "Physics", "Secret Unit Test", "Hidden Fair", "Ravi", "Suresh", "9000000001", "4321"]) assert.ok(!JSON.stringify(sent).includes(secret), `${secret} must not be sent`);

  await ask({ question: "and english?", history: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ question: `q${n}`, answer: `a${n}` })) });
  assert.deepEqual(ai.sent[1].messages.map((m) => m.content), [...[3, 4, 5, 6, 7, 8].flatMap((n) => [`q${n}`, `a${n}`]), "and english?"], "only the last six are sent along");
  assert.equal((await ask({ question: "" })).status, 400);
  assert.equal((await ask({ question: "x".repeat(501) })).status, 400);

  // Someone else's child, or no sign-in, gets nowhere.
  assert.equal((await p(`/parent/children/${id + 999}/info`, { question: "hi" })).status, 404);
  const page = (await owner("/info")).body;
  assert.deepEqual([page.ready, page.parents, page.today, page.exams, page.events], [true, true, 2, 2, 2]);
  assert.deepEqual(page.undated.map((e) => e.name), ["Secret Unit Test"], "the school is told which exams have no dates");

  // The school's own try-out, for one class or for all.
  ai.sent = [];
  await owner("/info/ask", { question: "exam?", class_name: "class 8" });
  assert.ok(ai.sent[0].system.includes("Physics") && !ai.sent[0].system.includes("Half-Yearly"));
  await owner("/info/ask", { question: "exam?" });
  assert.ok(ai.sent[1].system.includes("Physics") && ai.sent[1].system.includes("Half-Yearly"));
  assert.equal((await owner("/info/ask", { question: "exam?", class_name: "11" })).status, 400);

  // When the AI declines, fails or says nothing, the parent gets a plain sentence.
  ai.reply = { stop_reason: "refusal", content: [] };
  assert.match((await ask({ question: "hm" })).body.answer, /only help with exam dates/);
  ai.reply = { stop_reason: "max_tokens", content: [] };
  assert.equal((await ask({ question: "hm" })).status, 502);
  ai.fail = true;
  assert.equal((await ask({ question: "hm" })).status, 502);
});

test("questions are counted: a limit for each parent, one for the school, and nothing said is kept", async (t) => {
  const ai = fake();
  const { db, school, parentOf } = await start(t, ai, { INFO_DAILY_LIMIT: "33" });
  const owner = await school("Limit School");
  const a = await parentOf(owner, { name: "Ravi", cls: "5", section: "A", parent: "Suresh", phone: "9000000001" });
  const b = await parentOf(owner, { name: "Meena", cls: "5", section: "A", parent: "Asha", phone: "9000000002" });
  await owner("/info", { parents: true }, "PUT");
  const ask = ({ p, id }) => p(`/parent/children/${id}/info`, { question: "When is the zebra fair?" });
  for (let i = 0; i < 30; i++) assert.equal((await ask(a)).status, 200);
  assert.equal((await ask(a)).status, 429, "30 a day for one parent");
  for (let i = 0; i < 3; i++) assert.equal((await ask(b)).status, 200, "another parent can still ask");
  assert.equal((await ask(b)).status, 429, "the school's limit for the day");
  assert.equal(ai.sent.length, 33, "a refused question costs nothing");
  const rows = await db.query("SELECT * FROM info_usage", []);
  assert.deepEqual(rows.map((r) => r.n).sort((x, y) => x - y), [3, 30]);
  assert.ok(!JSON.stringify(rows).includes("zebra"));
});

test("a phone service signs in with the school's key and gets that school's dates only", async (t) => {
  const { db, school, parentOf, exam, client } = await start(t, null, { PUBLIC_URL: "https://school.example" });
  const owner = await school("Phone School");
  const other = await school("Secret School");
  await other("/events", { title: "Hidden Fair", starts_on: plus(3) });
  await parentOf(owner, { name: "Ravi Kumar", cls: "5", section: "A", parent: "Suresh Kumar", phone: "9000000001" });
  await exam(owner, "Half-Yearly", "5", "A", [{ subject: "Maths", date: plus(10), start: "09:00", end: "" }]);
  await owner("/events", { title: "Annual Day", starts_on: plus(20) });

  const { phone } = (await owner("/info")).body;
  assert.deepEqual([phone.on, phone.address], [false, "https://school.example/api/portal/phone/info"]);
  assert.match(phone.instructions, /answer the phone for Phone School/);
  assert.ok(!/undefined|the facts|exams_and_events/.test(phone.instructions));
  assert.match(phone.instructions, /dates are in school_dates/);
  assert.ok(!phone.instructions.includes("aapka swagat hai"), "the greeting is said once, by the voice service");
  assert.match(phone.greeting, /Phone School mein aapka swagat hai\. Main school ki AI assistant hoon/);
  assert.match(phone.hindi, /Phone School में आपका स्वागत है। मैं स्कूल की AI assistant हूँ/);
  assert.match(phone.english, /Welcome to Phone School\. I'm the school's AI assistant/);
  assert.equal(phone.command, 'curl -X POST "https://school.example/api/portal/phone/info" -H "Content-Type: application/json" -d "{}"');
  const { key } = (await owner("/info/phone-key", {})).body;
  assert.ok(!JSON.stringify((await owner("/info")).body).includes(key), "the key is shown once");
  assert.ok(!JSON.stringify(await db.query("SELECT * FROM info_desk", [])).includes(key), "only its fingerprint is stored");

  const caller = client();
  const call = (k, body = {}) => caller("/phone/info", body, "POST", k ? { Authorization: `Bearer ${k}` } : {});
  for (const wrong of ["", "s247_wrongwrongwrongwrongwrong", key + "x"]) assert.equal((await call(wrong)).status, 401);
  const five = (await call(key, { class_name: "Class 5 a" })).body;
  assert.deepEqual([five.found, five.class_name], [true, "5-A"]);
  assert.match(five.information, /Maths on .*9:00 am/);
  assert.match(five.information, /Annual Day/);
  for (const secret of ["Hidden Fair", "Ravi", "Suresh", "9000000001"]) assert.ok(!JSON.stringify(five).includes(secret));
  const all = (await call(key)).body;
  assert.equal(all.found, true);
  assert.match(all.information, /Class 5-A: Maths on/, "asked at the start of a call, it gives every class with its name");
  const none = (await call(key, { class_name: "12" })).body;
  assert.equal(none.found, false);
  assert.match(none.next, /classes are 5\./);
  assert.ok((await owner("/info")).body.phone.used, "the school can see it was used");

  const second = (await owner("/info/phone-key", {})).body.key;
  assert.equal((await call(key)).status, 401, "a new key stops the old one");
  assert.equal((await call(second)).status, 200);
  await owner("/info/phone-key/remove", {});
  assert.equal((await call(second)).status, 401);

  // The principal can use the page but does not hold the key.
  await owner("/users", { name: "P", email: "princ@example.test", role: "principal", password: "test-password-2" });
  const principal = client();
  await principal("/login", { email: "princ@example.test", password: "test-password-2" });
  assert.equal((await principal("/info")).body.phone, null);
  assert.equal((await principal("/info/phone-key", {})).status, 403);
});

test("a holiday sent as a notice is known to the assistant, in the app and on the phone", async (t) => {
  const ai = fake();
  const { db, school, parentOf, client } = await start(t, ai);
  const owner = await school("Notice School");
  const other = await school("Secret School");
  const five = await parentOf(owner, { name: "Ravi Kumar", cls: "5", section: "A", parent: "Suresh Kumar", phone: "9000000001" });
  await parentOf(owner, { name: "Meena Shah", cls: "6", section: "B", parent: "Asha Shah", phone: "9000000002" });
  await owner("/info", { parents: true }, "PUT");
  const send = async (from, n) => { const r = await from("/notices", n); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.id; };
  await parentOf(other, { name: "Hidden Child", cls: "5", section: "A", parent: "Hidden Parent", phone: "9000000003" });
  await send(other, { title: "Hidden holiday", body: "Closed." });
  assert.doesNotMatch((await owner("/info")).body.knows, /NOTICES/, "no heading when there are none");

  await send(owner, { title: "Winter Vacation: 1 to 10 January", body: "Dear Parents,\n\nThe school will remain closed for winter vacation." });
  await send(owner, { title: "Class 6 picnic", body: "Bring a hat.", audience: "6" });
  await send(owner, { title: "Bus change", body: "Call 90000 11111 or 0141-2345678, write to bus@school.test, see https://bus.test/x or pay bus@okupi. It leaves at 7:30 on 2027-01-10.", expires_on: plus(2) });
  await send(owner, { title: "Long one", body: "word ".repeat(190) });
  const gone = await send(owner, { title: "Taken back", body: "A mistake." });
  await owner(`/notices/${gone}/withdraw`, {});
  const old = await send(owner, { title: "Diwali break", body: "Closed." });
  const kept = await send(owner, { title: "Swimming all winter", body: "Every Friday.", expires_on: plus(30) });
  const over = await send(owner, { title: "Show is over", body: "It was fun.", expires_on: plus(1) });
  await db.query("UPDATE notices SET created_at = now() - interval '60 days' WHERE id IN ($1,$2)", [old, kept]);
  await db.query("UPDATE notices SET expires_on = $2 WHERE id=$1", [over, plus(-1)]);

  const page = (await owner("/info")).body;
  assert.equal(page.notices, 5);
  assert.doesNotMatch(page.knows, /No events or holidays are coming up/, "an empty calendar must not deny a holiday that is in a notice");
  assert.match(page.knows, /^Today is \w{3} \d+ \w+ \d{4}, \d\d:\d\d\. Tomorrow is \w{3} \d+ \w+ \d{4}\./);
  assert.match(page.knows, /- Winter Vacation: 1 to 10 January \(sent \w{3} \d+ \w+ \d{4}, for everyone\): Dear Parents, The school will remain closed/);
  assert.match(page.knows, /Class 6 picnic \(sent .*, for Class 6\): Bring a hat\./);
  assert.match(page.knows, /\.\.\. \(the rest is in the parent app\)/);
  assert.match(page.knows, /It leaves at 7:30 on 2027-01-10\./, "dates and times stay");
  for (const no of ["Taken back", "Diwali break", "Show is over", "Hidden", "90000 11111", "2345678", "bus@", "bus.test", "okupi"]) assert.ok(!page.knows.includes(no), `${no} must not be told`);

  // A parent hears what is for their child's class.
  await five.p(`/parent/children/${five.id}/info`, { question: "Is tomorrow a holiday?" });
  assert.match(ai.sent[0].system, /Winter Vacation: 1 to 10 January/);
  assert.ok(!ai.sent[0].system.includes("picnic"));

  const { key } = (await owner("/info/phone-key", {})).body;
  const call = async (body) => (await client()("/phone/info", body, "POST", { Authorization: `Bearer ${key}` })).body.information;
  assert.match(await call({}), /Winter Vacation[^]*picnic|picnic[^]*Winter Vacation/, "without a class the phone is given them all, each with its class");
  assert.doesNotMatch(await call({ class_name: "5-A" }), /picnic/);
  assert.match(page.phone.instructions, /look in both before you say/);

  for (let i = 0; i < 15; i++) await send(owner, { title: `Note ${i}.`, body: "x" });
  const many = (await owner("/info")).body;
  assert.equal(many.notices, 12);
  assert.ok(many.knows.includes("Note 14.") && !many.knows.includes("Note 2."), "the newest are kept");
});

test("numbers, links and addresses are taken out of a notice, and dates are not", () => {
  const hidden = "(given in the parent app)";
  for (const s of ["9000011111", "+91 90000 11111", "+919000011111", "919000011111", "900-001-1111", "0141-2345678", "123456789012", "www.school.test/pay", "HTTPS://X.TEST", "fees@okupi"]) assert.equal(forAnyone(`a ${s} b`).replaceAll("+", ""), `a ${hidden} b`, s);
  for (const s of ["1 January to 10 January 2027", "2027-01-10", "10/01/2027 at 9:30", "Rs 1,50,000", "31.12.2026 - 10.01.2027", "Classes 6-10, 2026-27", "9 2027-01-10"]) assert.equal(forAnyone(s), s);
});

test("a class can be said in many ways", () => {
  const known = [{ cls: "5", section: "A" }, { cls: "5", section: "B" }, { cls: "10", section: "" }, { cls: "Nursery", section: "" }];
  const said = (s) => { const c = findClass(s, known); return c && c.cls + (c.section && `-${c.section}`); };
  assert.deepEqual(["5-A", "5 a", "class 5B", "Standard 5", "10", "nursery", "7", "5-C", ""].map(said), ["5-A", "5-A", "5-B", "5", "10", "Nursery", null, null, null]);
});
