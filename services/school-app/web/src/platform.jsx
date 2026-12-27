/* School247's own page: every school, how many shared-number messages it has used this month, and its allowance. */
import { api, useLoad, Form, Loading, nice } from "./lib.jsx";

const num = (n) => Number(n).toLocaleString("en-IN");

export function Schools() {
  const { data: d, error, reload } = useLoad("/platform/schools");
  if (!d) return <Loading error={error} />;
  return (
    <>
      <h2>Schools ({d.schools.length})</h2>
      <div className={`card note ${d.shared ? "" : "amb"}`}>
        {d.shared
          ? <p><b>{num(d.used)} WhatsApp messages sent this month</b> from School247's shared number, across all schools. You pay Meta for these.</p>
          : <p><b>The shared WhatsApp number is not set up yet.</b> Until it is, every school's messages wait for a tap, and nothing here costs you anything.</p>}
        <p className="mut">Each school may send {num(d.standard)} messages a month unless you set a different allowance for it below. The count starts again on {nice(d.resets)}. A school that reaches its allowance keeps working; its messages wait for a tap.</p>
      </div>
      <div className="card"><div className="wrap"><table className="cards"><tbody>
        <tr><th>School</th><th>Students</th><th>Used this month</th><th>Allowance a month</th></tr>
        {d.schools.map((s) => { const over = s.used >= s.allowance; return (
          <tr key={s.id}><td><b>{s.name}</b></td><td data-label="Students">{num(s.students)}</td>
            <td data-label="Used"><span className={`tag ${over ? "red" : s.used >= s.allowance * 0.8 ? "amb" : ""}`}>{num(s.used)} of {num(s.allowance)}</span></td>
            <td data-label="Allowance" className="inline-form"><Form button="Save" reset={false} onSubmit={async (f) => { await api(`/platform/schools/${s.id}`, { method: "PUT", body: { allowance: f.allowance === "" ? null : Number(f.allowance) } }); await reload(); return "Saved."; }}>
              <input aria-label={`Allowance for ${s.name}`} name="allowance" type="number" min="0" max="1000000" inputMode="numeric" defaultValue={s.custom ? s.allowance : ""} placeholder={`${d.standard} (standard)`} /></Form></td></tr>); })}
      </tbody></table></div></div>
    </>
  );
}
