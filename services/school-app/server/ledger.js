import { daysBetween, today } from "./util.js";

/* Payments settle the oldest dues first. Everything about balances and ageing follows from that rule. */
export function settle(dues, payments, on = today()) {
  let money = payments.filter((p) => !p.cancelled_reason).reduce((sum, p) => sum + p.amount, 0);
  const paid = money;
  const lines = [...dues].sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id).map((d) => {
    const net = d.amount - d.discount - (d.waived || 0);
    const covered = Math.min(net, money);
    money -= covered;
    return { ...d, net, open: net - covered };
  });
  const open = lines.filter((l) => l.open > 0);
  const overdue = open.filter((l) => l.due_date < on);
  const total = (list) => list.reduce((sum, l) => sum + l.open, 0);
  const late = (l) => daysBetween(l.due_date, on);
  return {
    lines,
    charged: lines.length > 0, // nothing pending can mean all paid, or never charged
    billed: lines.reduce((sum, l) => sum + l.net, 0),
    paid,
    balance: total(open),
    overdue: total(overdue),
    daysLate: overdue.length ? late(overdue[0]) : 0,
    oldestDue: open[0]?.due_date ?? null,
    ageing: {
      notDue: total(open.filter((l) => l.due_date >= on)),
      d30: total(overdue.filter((l) => late(l) <= 30)),
      d60: total(overdue.filter((l) => late(l) > 30 && late(l) <= 60)),
      older: total(overdue.filter((l) => late(l) > 60)),
    },
  };
}
