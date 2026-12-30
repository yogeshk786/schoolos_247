/* Rules the school switches on. Each one says when it runs and what it does, and shows its last result. */
import { api, useLoad, useAction, Loading, Usage } from "./lib.jsx";
import { Icon } from "./icons.jsx";

const when = (iso) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function Automations({ me, go }) {
  const { data: d, error, reload } = useLoad("/automations");
  const { run, busy, notice } = useAction();
  if (!d) return <Loading error={error} />;
  const title = (key) => d.list.find((a) => a.key === key)?.title || key;
  const on = d.list.filter((a) => a.enabled).length;
  const p = d.pipeline;
  const cloud = p.mode === "cloud";
  return (
    <>
      <div className="row between"><h2>Automations</h2>
        <button className="btn" disabled={busy || !on} onClick={() => run(async () => {
          const { results } = await api("/automations/run", { method: "POST" });
          await reload();
          return results.length ? `Ran ${results.length} automation(s). See the history below.` : "Nothing was due. Each automation runs once a day.";
        })}><Icon name="bolt" /> Run now</button></div>
      {notice}
      <div className={`card note ${cloud ? "" : "amb"}`}>
        {cloud
          ? <p><b>Messages are sent automatically</b> by {p.channels.map((c) => ({ whatsapp: "WhatsApp", sms: "SMS", email: "email" }[c])).join(", then ")}, between {p.hours}. Receipts go at any time.</p>
          : <p><b>Messages are written automatically, but not sent.</b> They wait in <button className="btn sm alt" onClick={() => go("Messages")}>Messages</button> for a tap, because no channel is connected yet. {me.can.setup && <button className="btn sm" onClick={() => go("Channels")}>Connect a channel</button>}</p>}
        <p className="mut">{d.scheduled ? "The scheduler runs these every day at about 9:00 and 11:30, even if nobody opens the app." : "These run whenever someone opens the home screen or saves attendance. A daily timer is not set up yet."} Teachers and staff need a phone number on the <button className="btn sm alt" onClick={() => go("Staff")}>Staff</button> page to be nudged.</p>
      </div>
      <div className="card"><div className="row between"><h3>Sending today</h3><span className="eyebrow">{cloud ? `Limit ${p.dailyLimit} a day` : "By hand"}</span></div>
        <div className="pipe">
          {[[cloud ? "Waiting" : "To send by hand", cloud ? p.queued : p.ready, "amb"], ["Sent", p.sent, ""], ["Delivered", cloud && p.receipts ? p.delivered : "–", ""], ["Read", cloud && p.receipts ? p.read : "–", ""], ["Failed this week", p.failed, p.failed ? "red" : ""]]
            .map(([label, n, tone], i) => <div className={`pipe-step ${tone}`} key={label}>{i > 0 && <Icon name="arrow" />}<span><b>{n}</b><small>{label}</small></span></div>)}
        </div>
        {p.usage && <Usage u={p.usage} />}
        {cloud && !p.receipts && <p className="mut">Delivered and Read are reported only by WhatsApp, once its delivery reports are set up in Channels.</p>}
        <div className="row">
          <button className="btn alt" onClick={() => go("Messages")}>Open messages</button>
          {cloud && <button className="btn alt" disabled={busy} onClick={() => run(async () => {
            const r = await api("/messages/test", { method: "POST" });
            await reload();
            if (r.status === "sent") return "Test sent. Check your WhatsApp.";
            throw new Error(r.error || "The test is still waiting to be sent.");
          })}>Send a test to my number</button>}
        </div>
      </div>
      <div className="autos">
        {d.list.map((a) => (
          <div className={`card auto ${a.enabled ? "on" : ""}`} key={a.key}>
            <span className={`chip ${a.enabled ? "" : "off"}`}><Icon name={a.icon} /></span>
            <div className="auto-text"><b>{a.title}</b>
              <div className="flow"><span>When</span>{a.when}<Icon name="arrow" /><span>Then</span>{a.does}</div>
              <div className={a.last?.failed ? "err" : "mut"}>{a.last ? `Last ran ${when(a.last.ran_at)}: ${a.last.result.split("\n")[0]}` : a.enabled ? "On. It has not run yet." : "Off. This stays in Ready for you, for a person to approve."}</div></div>
            <button className="switch" role="switch" aria-checked={a.enabled} aria-label={a.title} disabled={busy} onClick={() => run(async () => { await api(`/automations/${a.key}`, { method: "PUT", body: { enabled: !a.enabled } }); await reload(); })}><i /></button>
          </div>
        ))}
      </div>
      <div className="card"><h3>Run history</h3>
        {d.history.map((r) => <div className="item" key={r.id}><div className="row between"><b>{title(r.key)}{r.failed && <span className="tag red">Failed</span>}</b><span className="eyebrow">{when(r.ran_at)}</span></div><div className={`pre ${r.failed ? "err" : ""}`}>{r.result}</div></div>)}
        {!d.history.length && <p className="mut">Nothing has run yet. Switch an automation on, then press Run now to see it work.</p>}
      </div>
    </>
  );
}
