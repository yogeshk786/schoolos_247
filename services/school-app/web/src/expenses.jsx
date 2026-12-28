/* Expenses: what the school spends, by kind, against a budget and against last month. */
import { useState } from "react";
import { api, useLoad, useAction, Form, Field, Modal, Loading, rs, nice } from "./lib.jsx";

const monthName = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const thisMonth = () => new Date().toLocaleDateString("en-CA").slice(0, 7);
const change = (now, was) => (was ? `${now >= was ? "Up" : "Down"} ${Math.round((Math.abs(now - was) / was) * 100)}% on last month` : "Nothing spent last month");

export function Expenses({ me }) {
  const [month, setMonth] = useState(thisMonth);
  const { data: d, error, reload } = useLoad(`/expenses?month=${month}`);
  const money = useLoad(me.can.fees ? "/money" : "/expenses");
  const [budget, setBudget] = useState(null);
  const { run, busy, notice } = useAction();
  if (!d) return <Loading error={error} />;
  const top = Math.max(1, ...d.byCategory.map((c) => Math.max(c.total, c.budget)));
  const flagged = d.byCategory.filter((c) => c.over || c.up);
  return (
    <>
      <h2>Expenses</h2>
      <div className="card figures three">
        <div className="figure"><span className="mut">Spent in {monthName(d.month)}</span><b className="num">{rs(d.total)}</b></div>
        <div className="figure"><span className="mut">Last month</span><b className="num">{rs(d.previous)}</b></div>
        <div className="figure"><span className="mut">Compared</span><b className={`num small ${d.previous && d.total > d.previous ? "red" : ""}`}>{change(d.total, d.previous)}</b></div>
      </div>
      {flagged.length > 0 && <div className="card note amb"><b>Worth a look</b>
        {flagged.map((c) => <p key={c.category}>{c.category}: {rs(c.total)} this month.{c.over && ` That is ${rs(c.total - c.budget)} over its budget of ${rs(c.budget)}.`}{c.up && ` Last month it was ${rs(c.last)}.`}</p>)}</div>}
      <div className="two">
        <div className="card"><h3>Write down an expense</h3>
          <Form button="Save expense" onSubmit={async (f) => { await api("/expenses", { method: "POST", body: f }); await reload(); return "Saved."; }}>
            <div className="form">
              <label>What it was for<input name="category" list="expense-kinds" required maxLength="40" placeholder="Electricity" /></label>
              <datalist id="expense-kinds">{d.categories.map((c) => <option key={c} value={c} />)}</datalist>
              <Field label="Amount (₹)" name="amount" type="number" min="1" required inputMode="numeric" />
              <Field label="Date" name="date" type="date" defaultValue={new Date().toLocaleDateString("en-CA")} max={new Date().toLocaleDateString("en-CA")} />
              <Field label="Paid to" name="paid_to" maxLength="80" />
              <Field label="How it was paid" name="mode" options={d.modes} />
              <Field label="Note or bill number" name="note" maxLength="200" />
            </div>
          </Form></div>
        <div className="card"><div className="row between"><h3>By kind of spending</h3><span className="mut">{monthName(d.month)}</span></div>
          {d.byCategory.map((c) => (
            <div className="item" key={c.category}>
              <div className="row between"><b>{c.category}{c.over && <span className="tag red">Over budget</span>}{!c.over && c.up && <span className="tag amb">Up on last month</span>}</b>
                <span>{rs(c.total)}{c.budget > 0 && <span className="mut"> of {rs(c.budget)}</span>}</span></div>
              <div className={`bar ${c.over ? "over" : ""}`}><i style={{ width: `${(c.total / top) * 100}%` }} /></div>
              <div className="row between"><span className="mut">Last month {rs(c.last)}</span>
                {me.can.fees && c.category !== "Salaries" && <button className="linkish" onClick={() => setBudget(c)}>{c.budget ? "Change budget" : "Set a budget"}</button>}</div>
            </div>))}
          {!d.byCategory.length && <p className="mut">Nothing spent this month yet.</p>}
          <p className="mut">Salaries are counted by themselves when a month is marked as paid in Payroll.</p>
        </div>
      </div>
      <div className="card">
        <div className="row filters"><label className="inline">Month<input type="month" aria-label="Month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>{notice}</div>
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Date</th><th>For</th><th>Paid to</th><th>How</th><th>Amount</th><th>Written by</th><th></th></tr>
          {d.list.map((e) => (
            <tr key={e.id} className={e.cancelled_reason ? "struck" : ""}><td>{nice(e.date)}</td><td data-label="For"><b>{e.category}</b>{e.note && <div className="mut">{e.note}</div>}</td><td data-label="Paid to">{e.paid_to}</td><td data-label="How">{e.mode}</td>
              <td data-label="Amount">{rs(e.amount)}</td><td data-label="Written by">{e.by}</td>
              <td>{e.cancelled_reason ? <span className="tag red">Cancelled: {e.cancelled_reason}</span> : d.canCancel && <button className="btn sm alt" disabled={busy} onClick={() => { const reason = prompt("Why is this expense cancelled?"); if (reason) run(async () => { await api(`/expenses/${e.id}/cancel`, { method: "POST", body: { reason } }); await reload(); }); }}>Cancel</button>}</td></tr>))}
        </tbody></table></div>
        {!d.list.length && <p className="mut">No expenses written down for {monthName(d.month)}.</p>}
      </div>
      {me.can.fees && Array.isArray(money.data) && <div className="card"><h3>Fees received against money spent</h3>
        <div className="wrap"><table className="cards"><tbody>
          <tr><th>Month</th><th>Fees received</th><th>Spent</th><th>Left over</th></tr>
          {[...money.data].reverse().map((m) => <tr key={m.month}><td><b>{monthName(m.month)}</b></td><td data-label="Fees received">{rs(m.income)}</td><td data-label="Spent">{rs(m.spent)}</td>
            <td data-label="Left over"><b className={m.left < 0 ? "minus" : ""}>{m.left < 0 ? `-${rs(-m.left)}` : rs(m.left)}</b></td></tr>)}
        </tbody></table></div></div>}
      {budget && <Modal title={`Monthly budget for ${budget.category}`} onClose={() => setBudget(null)}>
        <p className="mut">When more than this is spent in a month, it is flagged at the top of this page. Zero removes the budget.</p>
        <Form button="Save budget" reset={false} onSubmit={async (f) => { await api("/budgets", { method: "PUT", body: { category: budget.category, monthly: Number(f.monthly || 0) } }); await reload(); setBudget(null); }}>
          <Field label="Budget for one month (₹)" name="monthly" type="number" min="0" defaultValue={budget.budget || ""} inputMode="numeric" />
        </Form></Modal>}
    </>
  );
}
