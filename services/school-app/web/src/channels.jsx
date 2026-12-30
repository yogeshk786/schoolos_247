/* Where the school connects its own WhatsApp Business, SMS and email. Keys are typed here once and never shown again. */
import { useEffect, useRef, useState } from "react";
import { api, useLoad, useAction, Form, Field, Loading, Usage } from "./lib.jsx";
import { Icon } from "./icons.jsx";

const KINDS = [["reminder", "Late fee reminder"], ["due_soon", "Fee due soon"], ["receipt", "Fee receipt"], ["absent", "Absent today"], ["notice", "School notice"], ["enquiry", "Admission enquiry"], ["nudge", "Nudge to staff"], ["summary", "Weekly summary"]];
const INFO = {
  whatsapp: { icon: "Messages", title: "WhatsApp Business", line: "Messages go from your school's own WhatsApp Business number.",
    need: "You need a WhatsApp Business account from Meta, a permanent access token, the phone number ID, and one approved template with a single {{1}} between some fixed words. Meta rejects a template that starts or ends with {{1}}. For example: Hello, here is an update from the school office. {{1}} Please contact the office if you have any question." },
  sms: { icon: "Notices", title: "SMS (MSG91)", line: "Text messages, for parents who are not on WhatsApp.",
    need: "You need an MSG91 account and DLT-approved templates. In each template use these names where details go: ##parent##, ##student##, ##class##, ##amount##, ##date##, ##school##, ##link##." },
  email: { icon: "Homework", title: "Email", line: "Sent from your school's own mailbox. Used for staff, and for parents who have an email address.",
    need: "You need the outgoing mail (SMTP) details of a mailbox: server, port, username and password. Gmail and Google Workspace need an app password." },
};
const secret = (saved) => (saved ? "Saved. Leave empty to keep it." : "");

function Fields({ c }) {
  const s = c.settings;
  if (c.kind === "whatsapp") return (
    <div className="form">
      <Field label="Access token" name="token" type="password" autoComplete="off" placeholder={secret(c.saved.token)} required={!c.saved.token} />
      <Field label="Phone number ID" name="phone_id" defaultValue={s.phone_id} required />
      <Field label="Template name" name="template" defaultValue={s.template} placeholder="school_update" required />
      <Field label="Template language" name="language" defaultValue={s.language || "en"} />
      <Field label="App secret (for delivery reports)" name="app_secret" type="password" autoComplete="off" placeholder={secret(c.saved.app_secret)} />
    </div>
  );
  if (c.kind === "sms") return (
    <>
      <div className="form"><Field label="MSG91 auth key" name="authkey" type="password" autoComplete="off" placeholder={secret(c.saved.authkey)} required={!c.saved.authkey} /></div>
      <p className="mut">Template ID for each kind of message. Leave one empty and that kind is not sent by SMS.</p>
      <div className="form">{KINDS.map(([k, label]) => <Field key={k} label={label} name={`tpl_${k}`} defaultValue={s[`tpl_${k}`]} />)}</div>
    </>
  );
  return (
    <div className="form">
      <Field label="Mail server" name="host" defaultValue={s.host} placeholder="smtp.gmail.com" required />
      <Field label="Port" name="port" inputMode="numeric" defaultValue={s.port || "465"} required />
      <Field label="Username" name="user" defaultValue={s.user} autoComplete="off" />
      <Field label="Password" name="password" type="password" autoComplete="off" placeholder={secret(c.saved.password)} />
      <Field label="From name" name="from_name" defaultValue={s.from_name} placeholder="Your school's name" />
      <Field label="From address" name="from_email" type="email" defaultValue={s.from_email} required />
    </div>
  );
}

/* Facebook's sign-in window. Its script is loaded when the Channels page opens, so that the button can open the window at once. */
let facebook;
function loadFacebook(appId) {
  facebook ||= new Promise((resolve, reject) => {
    window.fbAsyncInit = () => { window.FB.init({ appId, autoLogAppEvents: true, xfbml: true, version: "v27.0" }); resolve(window.FB); };
    const s = Object.assign(document.createElement("script"), { src: "https://connect.facebook.net/en_US/sdk.js", async: true, defer: true, crossOrigin: "anonymous" });
    s.onerror = () => { facebook = null; reject(new Error("Facebook could not be loaded. Switch off any ad blocker, then reload this page.")); };
    document.head.append(s);
  });
  return facebook;
}
const fromFacebook = (origin) => { try { const host = new URL(origin).hostname; return host === "facebook.com" || host.endsWith(".facebook.com"); } catch { return false; } };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/* The school owner signs in with Facebook and picks the school's number. School247 does the rest on the server. */
function FacebookConnect({ signup, reload }) {
  const [state, setState] = useState({ loaded: false });
  const chosen = useRef(null);
  useEffect(() => {
    let alive = true;
    loadFacebook(signup.appId).then(() => alive && setState((s) => ({ ...s, loaded: true })), (err) => alive && setState({ loaded: false, error: err.message }));
    // The window reports the chosen account and number in a message of its own.
    const heard = (event) => {
      if (!fromFacebook(event.origin)) return;
      try { const data = JSON.parse(event.data); if (data.type === "WA_EMBEDDED_SIGNUP") chosen.current = data; } catch { /* some other message */ }
    };
    addEventListener("message", heard);
    return () => { alive = false; removeEventListener("message", heard); };
  }, [signup.appId]);
  const finish = async (code) => {
    // That report can arrive a moment after the window closes.
    for (let i = 0; i < 20 && chosen.current?.event !== "FINISH"; i++) await pause(150);
    const picked = chosen.current?.event === "FINISH" ? chosen.current.data : {};
    const r = await api("/channels/whatsapp/signup", { method: "POST", body: { code, waba_id: picked.waba_id, phone_number_id: picked.phone_number_id } });
    await reload();
    return r;
  };
  const start = () => {
    chosen.current = null;
    setState({ loaded: true, busy: true });
    // Called straight from the click, or the browser blocks the window.
    window.FB.login((response) => {
      const code = response?.authResponse?.code;
      if (!code) {
        setState({ loaded: true, error: chosen.current?.event === "ERROR" ? `Facebook reported a problem: ${chosen.current.data?.error_message || "unknown"}` : "The Facebook window was closed before it finished. Nothing was connected." });
        return;
      }
      finish(code).then((r) => setState({ loaded: true, done: `Connected ${r.number}.` }), (err) => setState({ loaded: true, error: err.message }));
    }, { config_id: signup.configId, response_type: "code", override_default_response_type: true, extras: { setup: {} } });
  };
  return (
    <div className="fb">
      <p>Sign in with Facebook and choose your school's WhatsApp number. School247 then sets up delivery reports and the message template for you.</p>
      <button className="btn" disabled={!state.loaded || state.busy} onClick={start}>{state.busy ? "Waiting for Facebook…" : "Connect with Facebook"}</button>
      {state.error && <p className="err" role="alert">{state.error}</p>}
      {state.done && <p className="ok">{state.done}</p>}
      <p className="mut">Use a number that is not on WhatsApp or WhatsApp Business on any phone. You will also need to add a payment method in WhatsApp Manager, because Meta charges for each message.</p>
    </div>
  );
}

const TEMPLATE_STATE = { APPROVED: ["", "Approved"], PENDING: ["amb", "Waiting for Meta's approval"], REJECTED: ["red", "Rejected by Meta"], PAUSED: ["red", "Paused by Meta"], DISABLED: ["red", "Disabled by Meta"] };
/* A number connected through Facebook: which number it is, and whether Meta has approved its message template. */
function Linked({ c, reload }) {
  const { run, busy, notice } = useAction();
  const [tone, label] = TEMPLATE_STATE[c.templateStatus] || ["amb", c.templateStatus];
  const waiting = c.templateStatus !== "APPROVED";
  return (
    <div className="linked">
      <div>Number <b>{c.number || "connected"}</b>{c.name && ` · ${c.name}`}</div>
      <div className="row">Message template <span className={`tag ${tone}`}>{label}</span>
        {waiting && <button className="btn sm alt" disabled={busy} onClick={() => run(async () => { const r = await api("/channels/whatsapp/check", { method: "POST" }); await reload(); return r.templateStatus === "APPROVED" ? "Approved. Messages now go out by themselves." : "Not approved yet."; })}>Check again</button>}</div>
      {notice}
      {c.templateStatus === "PENDING" && <p className="mut">Meta reviews the template, usually within a day. Until then your messages wait in Messages for a tap.</p>}
      {waiting && c.templateStatus !== "PENDING" && <p className="err">Meta will not send with this template. Open WhatsApp Manager, then Message templates, to see why, or disconnect and connect again.</p>}
      {c.templateCategory === "MARKETING" && <p className="mut">Meta has classed this template as Marketing, which costs more for each message than Utility.</p>}
    </div>
  );
}

function Channel({ c, ready, signup, included, usage, reload }) {
  const info = INFO[c.kind];
  const [open, setOpen] = useState(false);
  const { run, busy, notice } = useAction();
  const linked = c.connected && c.via === "signup";
  const pending = linked && c.templateStatus !== "APPROVED";
  // With School247's shared number there is nothing to connect. A school may still choose to use a number of its own.
  const shared = c.kind === "whatsapp" && included && !c.connected;
  const [own, setOwn] = useState(false);
  const byFacebook = c.kind === "whatsapp" && ready && signup && !c.connected && (!shared || own);
  return (
    <div className={`card channel ${shared || (c.connected && !pending) ? "on" : ""}`}>
      <div className="row between">
        <div className="row"><span className={`chip ${c.connected ? "ok" : "off"}`}><Icon name={info.icon} /></span>
          <div><b>{info.title}</b><div className="mut">{info.line}</div></div></div>
        <div className="row"><span className={`tag ${shared || (c.connected && !pending) ? "" : "amb"}`}>{shared ? "Included in your plan" : pending ? "Connected, waiting for Meta" : c.connected ? "Connected" : ready ? "Not connected" : "Locked"}</span>
          {ready && shared && !own && <button className="btn sm alt" onClick={() => setOwn(true)}>Use our own number</button>}
          {ready && !linked && (!shared || own) && <button className="btn sm alt" onClick={() => setOpen(!open)}>{open ? "Close" : c.connected ? "Change" : byFacebook ? "Enter keys by hand" : "Connect"}</button>}</div>
      </div>
      {c.unreadable && <p className="err">The saved keys can no longer be read. Press Connect and enter them again.</p>}
      {shared && <><p>Your messages go from School247's WhatsApp number, with your school's name in each one. There is nothing to set up and no separate bill.</p>
        {usage && <Usage u={usage} />}</>}
      {byFacebook && !open && <FacebookConnect signup={signup} reload={reload} />}
      {linked && <Linked c={c} reload={reload} />}
      {notice}
      {c.connected && !open && <div className="row">
        {!pending && <button className="btn sm" disabled={busy} onClick={() => run(async () => `Test sent to ${(await api(`/channels/${c.kind}/test`, { method: "POST" })).to}. Check that it arrived.`)}>Send a test to me</button>}
        <button className="btn sm alt" disabled={busy} onClick={() => run(async () => { await api(`/channels/${c.kind}/disconnect`, { method: "POST" }); await reload(); return "Disconnected. The saved keys were deleted."; })}>Disconnect</button>
      </div>}
      {open && <>
        <p className="mut">{info.need}</p>
        <Form button={c.connected ? "Save changes" : "Connect"} reset={false} onSubmit={async (f) => { await api(`/channels/${c.kind}`, { method: "PUT", body: f }); await reload(); setOpen(false); return "Saved. Now send a test."; }}>
          <Fields c={c} />
        </Form>
        {c.kind === "whatsapp" && c.hookUrl && <div className="hook"><b>For delivery reports</b>
          <p className="mut">In your Meta app, under WhatsApp, Configuration, set the webhook to these two values and subscribe to "messages".</p>
          <label>Callback URL<input readOnly value={c.hookUrl} onFocus={(e) => e.target.select()} /></label>
          <label>Verify token<input readOnly value={c.verify} onFocus={(e) => e.target.select()} /></label></div>}
      </>}
    </div>
  );
}

export function Channels({ onChange }) {
  const { data: d, error, reload } = useLoad("/channels");
  if (!d) return <Loading error={error} />;
  // A number connected through Facebook does not send until Meta approves its template.
  const any = d.shared || d.list.some((c) => c.connected && !(c.via === "signup" && c.templateStatus !== "APPROVED"));
  const waiting = d.list.some((c) => c.connected && c.via === "signup" && c.templateStatus !== "APPROVED");
  const both = async () => { await reload(); await onChange(); };
  return (
    <>
      <h2>Channels</h2>
      {!d.ready && <div className="card note amb"><p><b>{d.shared ? "Your own SMS, email or WhatsApp number cannot be connected yet." : "Channels are locked."}</b> One setup step is missing on the School247 server, so no key can be saved safely yet. Nothing is wrong with your school.</p>
        <p>If you run this site, do this once:</p>
        <ol><li>In Vercel, open the project, then Settings, then Environment Variables.</li>
          <li>Add a variable named <b>CHANNEL_SECRET</b>. Its value is any long random text. Save it for Production.</li>
          <li>Press Redeploy, wait two minutes, and reload this page.</li></ol>
        <p className="mut">The secret is what keeps every school's keys encrypted. Do not change it later, or every school has to connect again.</p></div>}
      {d.ready && <div className={`card note ${any ? "" : "amb"}`}>
        <p>{any ? <><b>Messages go out by themselves.</b> Each one tries WhatsApp first, then SMS, then email, and moves to the next if one refuses it.</>
          : waiting ? <><b>WhatsApp is connected, but Meta has not approved its message template yet.</b> Until it does, every message waits for a tap in Messages.</>
            : <><b>Nothing is connected, so every message waits for a tap in Messages.</b> Connect one channel and messages start going out by themselves.</>}</p>
        <p className="mut">Your keys and passwords are encrypted when saved and are never shown again, to you or to anyone else.</p>
      </div>}
      {d.list.map((c) => <Channel key={c.kind} c={c} ready={d.ready} signup={d.signup} included={d.shared} usage={d.usage} reload={both} />)}
    </>
  );
}
