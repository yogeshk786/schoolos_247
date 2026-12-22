const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const rs = (n) => "₹" + Number(n).toLocaleString("en-IN");
const nice = (s) => new Date(s + "T00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

let data;
let view = "home", attCls = null, attDraft = {}, parentId = null, feeFilter = "pending";

async function api(method, path, body) {
  const res = await fetch("/api" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Request failed.");
  return json;
}
const refresh = async () => { data = await api("GET", "/state"); };

const byId = (id) => data.students.find((s) => s.id === Number(id));
const classes = () => [...new Set(data.students.map((s) => s.cls))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
const status = (s) => s.balance <= 0 ? '<span class="tag">Paid</span>'
  : s.daysLate > 0 ? `<span class="tag red">${s.daysLate} days overdue</span>`
  : `<span class="tag amb">Due ${nice(s.due)}</span>`;

const TABS = [["home", "Dashboard"], ["adm", "Admissions"], ["fees", "Fees"], ["att", "Attendance"], ["parent", "Parent's phone"], ["next", "Coming next"], ["setup", "Setup"]];
const STAGES = ["New enquiry", "Contacted", "Visit done", "Admitted"];
const card = (t, v, s) => `<div class="card"><div class="mut">${t}</div><div class="num">${v}</div><div class="mut">${s}</div></div>`;
const sum = (list, key) => list.reduce((a, x) => a + x[key], 0);

const views = {
  home() {
    const st = data.students;
    const over = st.filter((s) => s.balance > 0 && s.daysLate > 0);
    const marked = Object.values(data.attendance), present = marked.filter(Boolean).length;
    const open = data.leads.filter((l) => l.stage < 3).length, fresh = data.leads.filter((l) => l.stage === 0).length;
    const pending = classes().filter((c) => st.some((s) => s.cls === c && !(s.id in data.attendance)));
    const todo = [
      over.length && [`${over.length} families are overdue on fees`, "fees", "Review reminders"],
      fresh && [`${fresh} new admission enquiries are waiting for a reply`, "adm", "Follow up"],
      pending.length && [`Attendance not marked for Class ${esc(pending.join(", "))}`, "att", "Mark now"],
    ].filter(Boolean);
    return `<h2>Today, ${nice(data.today)}</h2><div class="grid">
    ${card("Fees collected", rs(sum(st, "paid")), "of " + rs(sum(st, "fee")) + " billed")}
    ${card("Overdue", rs(sum(over, "balance")), over.length + " students")}
    ${card("Attendance today", marked.length ? Math.round((present / marked.length) * 100) + "%" : "—", marked.length ? present + " of " + marked.length + " present" : "Not marked yet")}
    ${card("Open enquiries", open, fresh + " not yet contacted")}</div>
    <div class="card"><h3>Needs your attention</h3>${todo.map((a) => `<div class="row between"><span>${a[0]}</span><button class="btn sm alt" data-act="go" data-v="${a[1]}">${a[2]}</button></div>`).join("") || '<span class="mut">All caught up.</span>'}</div>
    <div class="card"><h3>Fee collection by class</h3>${classes().map((c) => {
      const g = st.filter((s) => s.cls === c), p = Math.round((sum(g, "paid") / (sum(g, "fee") || 1)) * 100);
      return `<div class="row between"><span>Class ${esc(c)}</span><b>${p}%</b></div><progress max="100" value="${p}"></progress>`;
    }).join("")}</div>`;
  },
  adm() {
    return `<div class="row between"><h2>Admissions</h2><button class="btn" data-act="newLead">+ Add enquiry</button></div>
    <div class="pipe">${STAGES.map((n, i) => {
      const ls = data.leads.filter((l) => l.stage === i);
      return `<div class="col"><b>${n}</b> <span class="mut">${ls.length}</span>${ls.map((l) => `<div class="card"><b>${esc(l.child)}</b> · Class ${esc(l.cls)}<div class="mut">${esc(l.parent)} · ${esc(l.source)}<br>${nice(l.date)}</div>${i < 3 ? `<div class="row"><button class="btn sm alt" data-act="leadMsg" data-id="${l.id}">WhatsApp</button><button class="btn sm" data-act="leadNext" data-id="${l.id}">${["Contacted", "Visited", "Admit"][i]} →</button></div>` : ""}</div>`).join("")}</div>`;
    }).join("")}</div>`;
  },
  fees() {
    const list = data.students.filter((s) => feeFilter === "all" || s.balance > 0).sort((a, b) => b.daysLate - a.daysLate);
    return `<div class="row between"><h2>Fees</h2><button class="btn" data-act="remind">Send reminders…</button></div>
    <div class="card"><div class="row">${[["pending", "Who owes"], ["all", "All students"]].map((f) => `<button class="btn sm ${feeFilter === f[0] ? "" : "alt"}" data-act="filter" data-v="${f[0]}">${f[1]}</button>`).join("")}</div>
    <div class="wrap"><table><tr><th>Student</th><th>Class</th><th>Parent</th><th>Paid</th><th>Balance</th><th>Status</th><th></th></tr>
    ${list.map((s) => `<tr><td><b>${esc(s.name)}</b></td><td>${esc(s.cls)}</td><td>${esc(s.parent)}</td><td>${rs(s.paid)}</td><td><b>${rs(s.balance)}</b></td><td>${status(s)}</td><td><button class="btn sm alt" data-act="ledger" data-id="${s.id}">${s.balance > 0 ? "Record payment" : "View"}</button></td></tr>`).join("") || '<tr><td colspan="7">No pending fees.</td></tr>'}</table></div></div>`;
  },
  att() {
    const cs = classes();
    if (!cs.includes(attCls)) attCls = cs[0];
    const g = data.students.filter((s) => s.cls === attCls);
    g.forEach((s) => { if (!(s.id in attDraft)) attDraft[s.id] = data.attendance[s.id] ?? true; });
    return `<h2>Attendance · ${nice(data.today)}</h2><div class="card"><div class="row">${cs.map((c) => `<button class="btn sm ${c === attCls ? "" : "alt"}" data-act="cls" data-v="${esc(c)}">Class ${esc(c)}</button>`).join("")}</div>
    <p class="mut">Everyone starts as present. Tap only the absent students.</p>
    <table>${g.map((s) => `<tr><td>${esc(s.name)}</td><td class="right"><button class="btn sm ${attDraft[s.id] ? "alt" : "absent"}" data-act="toggle" data-id="${s.id}">${attDraft[s.id] ? "Present" : "Absent"}</button></td></tr>`).join("")}</table>
    <p><button class="btn" data-act="saveAtt">Save attendance</button></p></div>`;
  },
  parent() {
    if (!byId(parentId)) parentId = data.students[0]?.id;
    const s = byId(parentId);
    if (!s) return "<p>Add students in Setup.</p>";
    const m = data.messages.filter((x) => x.student_id === s.id);
    return `<h2>What the parent sees</h2><label class="narrow">Parent of<select data-change="parent">${data.students.map((x) => `<option value="${x.id}" ${x.id === s.id ? "selected" : ""}>${esc(x.name)} (Class ${esc(x.cls)})</option>`).join("")}</select></label>
    <div class="phone"><div class="top"><b>${esc(data.school)}</b><div>to ${esc(s.parent)} · WhatsApp preview</div></div><div class="chat">
    ${m.map((x) => `<div class="msg">${esc(x.body)}<small>${esc(x.sent_at)}</small></div>`).join("") || '<div class="msg">No messages yet. Send a fee reminder, record a payment or mark this student absent.</div>'}</div></div>`;
  },
  next() {
    return `<h2>Coming next</h2><p class="mut">Not part of this demo. Tell us which matters most to your school.</p><div class="grid">${[
      ["Exams and report cards", "Enter marks and share results with parents."], ["Compliance tracker", "Certificate expiry dates with reminders."], ["Parent and teacher apps", "For schools that need more than WhatsApp."], ["Assistant", "Ask “who is below 75% attendance?” and get a draft message."], ["Ready-made automations", "Absence alerts and receipts without manual steps."], ["Student programs", "Robotics, coding and foundation courses with partners."]]
      .map((x) => `<div class="card"><h3>${x[0]}</h3><div class="mut">${x[1]}</div></div>`).join("")}</div>`;
  },
  setup() {
    return `<h2>Setup</h2><div class="card"><h3>School</h3><label>School name<input id="sname" value="${esc(data.school)}"></label><label>Parent message language<select id="slang"><option value="en">English</option><option value="hi" ${data.lang === "hi" ? "selected" : ""}>Hindi</option></select></label><button class="btn" data-act="saveSchool">Save</button></div>
    <div class="card"><h3>Use the school's own students</h3><div class="mut">Copy rows from Excel and paste below. Columns: Student name, Class, Parent name, Phone, Term fee, Paid, Due date (YYYY-MM-DD). This replaces the current student list.</div>
    <p><textarea id="csv" rows="6" placeholder="Riya Jain, 5, Manish Jain, 9800000000, 18000, 6000, 2026-12-01"></textarea></p><button class="btn" data-act="import">Import students</button> <span id="err" class="err"></span></div>
    <div class="card"><h3>Start over</h3><p class="mut">Erases the demo data on the server and restores the samples.</p><button class="btn alt" data-act="reset">Reset demo</button></div>`;
  },
};

function render() {
  $("#school").textContent = data.school;
  $("#nav").innerHTML = TABS.map((t) => `<button class="${view === t[0] ? "on" : ""}" data-act="go" data-v="${t[0]}">${t[1]}</button>`).join("");
  $("#main").innerHTML = views[view]();
}

let timer;
function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(timer);
  timer = setTimeout(() => el.classList.remove("show"), 2600);
}
const dlg = $("#dlg");
function modal(html) {
  dlg.innerHTML = html;
  if (!dlg.open) dlg.showModal();
}
const close = '<button class="btn alt" data-act="close">Close</button>';

/* Approval step: the server records nothing until the owner confirms. */
let pendingType = null;
async function approve(type, ids, title) {
  const { drafts } = await api("POST", "/messages/preview", { type, ids });
  if (!drafts.length) return toast("Nobody to message.");
  pendingType = type;
  modal(`<h3>${esc(title)}</h3><div class="mut">Untick anyone you want to skip. Nothing is sent until you approve.</div>
  <div class="scroll">${drafts.map((d) => `<label class="row"><input type="checkbox" class="pick" value="${d.id}" checked> <span>${esc(d.to)}</span></label>`).join("")}</div>
  <div class="mut">Preview of the first message</div><div class="msg me">${esc(drafts[0].body)}</div>
  <div class="row"><button class="btn" data-act="approve">Approve and send</button>${close}</div>`);
}

function ledger(id) {
  const s = byId(id);
  modal(`<h3>${esc(s.name)} · Class ${esc(s.cls)}</h3><div class="mut">${esc(s.parent)} · ${esc(s.phone)}</div>
  <p>Term fee <b>${rs(s.fee)}</b> · Paid <b>${rs(s.paid)}</b> · Balance <b>${rs(s.balance)}</b></p>
  <table>${s.payments.map((p) => `<tr><td>#${p.no}</td><td>${nice(p.date)}</td><td>${esc(p.mode)}</td><td>${rs(p.amount)}</td><td><button class="btn sm alt" data-act="receipt" data-id="${s.id}" data-no="${p.no}">Receipt</button></td></tr>`).join("") || "<tr><td>No payments yet</td></tr>"}</table>
  ${s.balance > 0 ? `<h3>Record a payment</h3><label>Amount<input id="amt" type="number" min="1" max="${s.balance}" value="${s.balance}"></label><label>Mode<select id="mode"><option>UPI</option><option>Cash</option><option>Cheque</option></select></label><label>Reference (optional)<input id="ref"></label>
  <div class="row"><button class="btn" data-act="pay" data-id="${s.id}">Save and send receipt</button>${close}</div>` : `<p>${close}</p>`}`);
}
function receipt(id, no) {
  const s = byId(id), p = s.payments.find((x) => x.no === Number(no));
  modal(`<h2>${esc(data.school)}</h2><div class="mut">Fee receipt #${p.no} · ${nice(p.date)}</div>
  <table><tr><th>Student</th><td>${esc(s.name)}, Class ${esc(s.cls)}</td></tr><tr><th>Parent</th><td>${esc(s.parent)}</td></tr><tr><th>Amount received</th><td><b>${rs(p.amount)}</b></td></tr><tr><th>Mode</th><td>${esc(p.mode)} ${esc(p.ref)}</td></tr><tr><th>Balance</th><td>${rs(s.balance)}</td></tr></table>
  <p class="row noprint"><button class="btn" data-act="print">Print or save as PDF</button>${close}</p>`);
}

const val = (id) => $("#" + id).value.trim();
let resetArmed = false;

const actions = {
  go: (d) => { view = d.v; attDraft = {}; render(); },
  filter: (d) => { feeFilter = d.v; render(); },
  cls: (d) => { attCls = d.v; render(); },
  toggle: (d) => { attDraft[d.id] = !attDraft[d.id]; render(); },
  close: () => dlg.close(),
  print: () => window.print(),
  ledger: (d) => ledger(d.id),
  receipt: (d) => receipt(d.id, d.no),
  async pay(d) {
    const { receiptNo } = await api("POST", `/students/${d.id}/payments`, { amount: Number(val("amt")), mode: val("mode"), ref: val("ref") });
    await refresh();
    parentId = Number(d.id);
    render();
    receipt(d.id, receiptNo);
    toast("Payment saved. Receipt message sent (simulated).");
  },
  async remind() {
    const ids = data.students.filter((s) => s.balance > 0 && s.daysLate > 0).map((s) => s.id);
    if (!ids.length) return toast("Nobody is overdue.");
    await approve("reminder", ids, `Fee reminders to ${ids.length} parents`);
  },
  async approve() {
    const ids = [...dlg.querySelectorAll(".pick:checked")].map((c) => Number(c.value));
    if (!ids.length) return dlg.close();
    const { sent } = await api("POST", "/messages", { type: pendingType, ids });
    await refresh();
    if (pendingType !== "enquiry") parentId = ids[0];
    dlg.close();
    render();
    toast(`${sent} message(s) sent (simulated).`);
  },
  async saveAtt() {
    const records = Object.fromEntries(data.students.filter((s) => s.cls === attCls).map((s) => [s.id, attDraft[s.id]]));
    const { absent } = await api("POST", "/attendance", { cls: attCls, records });
    await refresh();
    render();
    toast("Attendance saved for Class " + attCls);
    if (absent.length) await approve("absent", absent, "Tell parents of absent students");
  },
  leadMsg: (d) => approve("enquiry", [Number(d.id)], "Follow up on this enquiry"),
  async leadNext(d) {
    const { admitted } = await api("POST", `/leads/${d.id}/advance`, {});
    await refresh();
    render();
    if (admitted) toast("Admitted and added to students and fees.");
  },
  newLead: () => modal(`<h3>New enquiry</h3><label>Child's name<input id="lc"></label><label>Class<input id="lk"></label><label>Parent's name<input id="lp"></label><label>Phone<input id="lh"></label><label>Source<select id="ls"><option>Walk-in</option><option>Phone call</option><option>Website form</option><option>Parent referral</option></select></label><div class="row"><button class="btn" data-act="addLead">Add</button>${close}</div>`),
  async addLead() {
    await api("POST", "/leads", { child: val("lc"), cls: val("lk"), parent: val("lp"), phone: val("lh"), source: val("ls") });
    await refresh();
    dlg.close();
    render();
  },
  async saveSchool() {
    await api("PUT", "/school", { name: val("sname"), lang: val("slang") });
    await refresh();
    render();
    toast("Saved");
  },
  async import() {
    try {
      const { imported } = await api("POST", "/students/import", { rows: $("#csv").value });
      await refresh();
      parentId = null;
      view = "home";
      render();
      toast(`Imported ${imported} student(s)`);
    } catch (err) {
      $("#err").textContent = err.message;
    }
  },
  async reset() {
    if (!resetArmed) {
      resetArmed = true;
      setTimeout(() => { resetArmed = false; }, 4000);
      return toast("Tap Reset demo again to erase and restore sample data");
    }
    resetArmed = false;
    await api("POST", "/reset", {});
    await refresh();
    attDraft = {};
    parentId = null;
    view = "home";
    render();
  },
};

let busy = false;
document.addEventListener("click", async (e) => {
  const button = e.target.closest("[data-act]");
  if (!button || busy) return;
  busy = true; // stops a double tap recording a payment twice
  try {
    await actions[button.dataset.act](button.dataset);
  } catch (err) {
    toast(err.message);
  } finally {
    busy = false;
  }
});
document.addEventListener("change", (e) => {
  if (e.target.dataset.change === "parent") {
    parentId = Number(e.target.value);
    render();
  }
});

refresh().then(render).catch((err) => { $("#main").textContent = err.message; });
