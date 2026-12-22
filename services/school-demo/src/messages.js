import { nice } from "./dates.js";

export const rupees = (n) => "₹" + Number(n).toLocaleString("en-IN");

export const templates = {
  reminder: (school, lang, s) => lang === "hi"
    ? `नमस्ते ${s.parent} जी,\n${s.name} (कक्षा ${s.cls}) की ${rupees(s.balance)} फीस बाकी है। अंतिम तारीख: ${nice(s.due)}।\nकृपया जमा करें। धन्यवाद।\n${school}`
    : `Dear ${s.parent},\nFee of ${rupees(s.balance)} is pending for ${s.name} (Class ${s.cls}). Due date: ${nice(s.due)}.\nKindly pay at your convenience.\n${school}`,
  receipt: (school, lang, s, p) => lang === "hi"
    ? `धन्यवाद ${s.parent} जी। ${s.name} के लिए ${rupees(p.amount)} (${p.mode}) प्राप्त हुए।\nरसीद नं. ${p.no}। बाकी: ${rupees(s.balance)}\n${school}`
    : `Thank you ${s.parent}. We received ${rupees(p.amount)} (${p.mode}) for ${s.name}.\nReceipt no. ${p.no}. Balance: ${rupees(s.balance)}\n${school}`,
  absent: (school, lang, s, date) => lang === "hi"
    ? `${s.parent} जी, ${s.name} ${nice(date)} को स्कूल में अनुपस्थित रहे। कृपया कारण बताएं।\n${school}`
    : `Dear ${s.parent}, ${s.name} was marked absent on ${nice(date)}. Please let us know the reason.\n${school}`,
  enquiry: (school, lang, l) => lang === "hi"
    ? `नमस्ते ${l.parent} जी, ${l.child} (कक्षा ${l.cls}) के प्रवेश के लिए धन्यवाद। आप स्कूल कब देखने आ सकते हैं?\n${school}`
    : `Hello ${l.parent}, thank you for your admission enquiry for ${l.child} (Class ${l.cls}). When would you like to visit the school?\n${school}`,
};
