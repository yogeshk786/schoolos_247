export const rupees = (n) => "₹" + Number(n).toLocaleString("en-IN");
export const nice = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const T = {
  reminder: {
    en: (v) => `Dear ${v.parent},\nFee of ${rupees(v.balance)} is pending for ${v.name} (Class ${v.cls}). Due since ${nice(v.due)}.\nDetails: ${v.link}\n${v.school}`,
    hi: (v) => `नमस्ते ${v.parent} जी,\n${v.name} (कक्षा ${v.cls}) की ${rupees(v.balance)} फीस बाकी है। देय तारीख: ${nice(v.due)}।\nविवरण: ${v.link}\n${v.school}`,
  },
  due_soon: {
    en: (v) => `Dear ${v.parent},\nA fee for ${v.name} (Class ${v.cls}) is due on ${nice(v.due)}. Total pending: ${rupees(v.balance)}.\nDetails: ${v.link}\n${v.school}`,
    hi: (v) => `नमस्ते ${v.parent} जी,\n${v.name} (कक्षा ${v.cls}) की फीस ${nice(v.due)} को देय है। कुल बाकी: ${rupees(v.balance)}।\nविवरण: ${v.link}\n${v.school}`,
  },
  receipt: {
    en: (v) => `Thank you ${v.parent}. We received ${rupees(v.amount)} (${v.mode}) for ${v.name}.\nReceipt no. ${v.no}. Balance: ${rupees(v.balance)}\nReceipt: ${v.link}\n${v.school}`,
    hi: (v) => `धन्यवाद ${v.parent} जी। ${v.name} के लिए ${rupees(v.amount)} (${v.mode}) प्राप्त हुए।\nरसीद नं. ${v.no}। बाकी: ${rupees(v.balance)}\nरसीद: ${v.link}\n${v.school}`,
  },
  absent: {
    en: (v) => `Dear ${v.parent}, ${v.name} was marked absent on ${nice(v.date)}. Please let us know the reason.\n${v.school}`,
    hi: (v) => `${v.parent} जी, ${v.name} ${nice(v.date)} को स्कूल में अनुपस्थित रहे। कृपया कारण बताएं।\n${v.school}`,
  },
  notice: {
    en: (v) => `Dear ${v.parent},\n${v.title}\n${v.text}\n${v.school}`,
    hi: (v) => `नमस्ते ${v.parent} जी,\n${v.title}\n${v.text}\n${v.school}`,
  },
  urgent: {
    en: (v) => `URGENT from ${v.school}\n${v.title}\n${v.text}`,
    hi: (v) => `ज़रूरी सूचना: ${v.school}\n${v.title}\n${v.text}`,
  },
  enquiry: {
    en: (v) => `Hello ${v.parent}, thank you for your admission enquiry for ${v.name} (Class ${v.cls}). When would you like to visit the school?\n${v.school}`,
    hi: (v) => `नमस्ते ${v.parent} जी, ${v.name} (कक्षा ${v.cls}) के प्रवेश के लिए धन्यवाद। आप स्कूल कब देखने आ सकते हैं?\n${v.school}`,
  },
};
/* The same details by the names an SMS template uses for them, as plain text. */
export function variables(v) {
  const out = { parent: v.parent, student: v.name, class: v.cls, amount: v.amount ?? v.balance, balance: v.balance, date: v.due || v.date ? nice(v.due || v.date) : undefined,
    school: v.school, link: v.link, title: v.title, text: v.text, receipt: v.no, mode: v.mode };
  return Object.fromEntries(Object.entries(out).filter(([, x]) => x !== undefined && x !== null && x !== "").map(([k, x]) => [k, String(x)]));
}
export const compose = (kind, lang, values) => T[kind][lang === "hi" ? "hi" : "en"](values);
