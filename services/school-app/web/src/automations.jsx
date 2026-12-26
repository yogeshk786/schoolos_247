/* Rules the school switches on. Each one says when it runs and what it does, and shows its last result. */
import { api, useLoad, useAction, Loading } from "./lib.jsx";
import { Icon } from "./shell.jsx";

const when = (iso) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function Automations({ me, go }) {
  const { data: d, error, reload } = useLoad("/automations");
  const { run, busy, notice } = useAction();
  if (!d) return <Loading error={error} />;
  const title = (key) => d.list.find((a) => a.key === key)?.title || key;
  const on = d.list.filter((a) => a.enabled).length;
  return (
    <>
      <div className="row between"><h2>Automations</h2>
        <button className="btn" disabled={busy || !on} onClick={() => run(async () => {
          const { results } = await api("/automations/run", { method: "POST" });
          await reload();
          return results.length ? `Ran ${results.length} automation(s). See the history below.` : "Nothing was due. Each automation runs once a day.";
        })}><Icon name="bolt" /> Run now</button></div>
      {notice}
      <div className={`card note ${d.sending === "cloud" ? "" : "amb"}`}>
        {d.sending === "cloud"
          ? <p><b>Messages are sent automatically</b> through WhatsApp Business as soon as an automation writes them.</p>
          : <p><b>Messages are written automatically, but not sent.</b> They wait in <button className="btn sm alt" onClick={() => go("Messages")}>Messages</button> for a tap, because WhatsApp Business is not connected yet.</p>}
        <p className="mut">{d.scheduled ? "The scheduler runs these every day at about 9:00 and 11:30, even if nobody opens the app." : "These run whenever someone opens the home screen or saves attendance. A daily timer is not set up yet."} Teachers and staff need a phone number in <button className="btn sm alt" onClick={() => go("Settings")}>Settings</button> to be nudged.</p>
      </div>
      <div className="autos">
        {d.list.map((a) => (
          <div className={`card auto ${a.enabled ? "on" : ""}`} key={a.key}>
            <span className={`chip ${a.enabled ? "" : "off"}`}><Icon name={a.icon} /></span>
            <div className="auto-text"><b>{a.title}</b>
              <div className="flow"><span>When</span>{a.when}<Icon name="arrow" /><span>Then</span>{a.does}</div>
              <div className="mut">{a.last ? `Last ran ${when(a.last.ran_at)}: ${a.last.result.split("\n")[0]}` : a.enabled ? "On. It has not run yet." : "Off. This stays in Ready for you, for a person to approve."}</div></div>
            <button className="switch" role="switch" aria-checked={a.enabled} aria-label={a.title} disabled={busy} onClick={() => run(async () => { await api(`/automations/${a.key}`, { method: "PUT", body: { enabled: !a.enabled } }); await reload(); })}><i /></button>
          </div>
        ))}
      </div>
      <div className="card"><h3>Run history</h3>
        {d.history.map((r) => <div className="item" key={r.id}><div className="row between"><b>{title(r.key)}</b><span className="eyebrow">{when(r.ran_at)}</span></div><div className="pre">{r.result}</div></div>)}
        {!d.history.length && <p className="mut">Nothing has run yet. Switch an automation on, then press Run now to see it work.</p>}
      </div>
    </>
  );
}
