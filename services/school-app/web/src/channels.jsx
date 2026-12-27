/* Where the school connects its own WhatsApp Business, SMS and email. Keys are typed here once and never shown again. */
import { useState } from "react";
import { api, useLoad, useAction, Form, Field, Loading } from "./lib.jsx";
import { Icon } from "./shell.jsx";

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

function Channel({ c, ready, reload }) {
  const info = INFO[c.kind];
  const [open, setOpen] = useState(false);
  const { run, busy, notice } = useAction();
  return (
    <div className={`card channel ${c.connected ? "on" : ""}`}>
      <div className="row between">
        <div className="row"><span className={`chip ${c.connected ? "ok" : "off"}`}><Icon name={info.icon} /></span>
          <div><b>{info.title}</b><div className="mut">{info.line}</div></div></div>
        <div className="row"><span className={`tag ${c.connected ? "" : "amb"}`}>{c.connected ? "Connected" : "Not connected"}</span>
          <button className="btn sm alt" onClick={() => setOpen(!open)}>{open ? "Close" : c.connected ? "Change" : "Connect"}</button></div>
      </div>
      {c.unreadable && <p className="err">The saved keys can no longer be read. Press Connect and enter them again.</p>}
      {notice}
      {c.connected && !open && <div className="row">
        <button className="btn sm" disabled={busy} onClick={() => run(async () => `Test sent to ${(await api(`/channels/${c.kind}/test`, { method: "POST" })).to}. Check that it arrived.`)}>Send a test to me</button>
        <button className="btn sm alt" disabled={busy} onClick={() => run(async () => { await api(`/channels/${c.kind}/disconnect`, { method: "POST" }); await reload(); return "Disconnected. The saved keys were deleted."; })}>Disconnect</button>
      </div>}
      {open && <>
        <p className="mut">{info.need}</p>
        <Form button={c.connected ? "Save changes" : "Connect"} reset={false} onSubmit={async (f) => { await api(`/channels/${c.kind}`, { method: "PUT", body: f }); await reload(); setOpen(false); return "Saved. Now send a test."; }}>
          <fieldset disabled={!ready} style={{ border: 0, padding: 0, margin: 0 }}><Fields c={c} /></fieldset>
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
  const any = d.list.some((c) => c.connected);
  const both = async () => { await reload(); await onChange(); };
  return (
    <>
      <h2>Channels</h2>
      {!d.ready && <div className="card note amb"><p><b>Channels cannot be saved yet.</b> The site owner has to add a secret named CHANNEL_SECRET to the server first. It is what keeps every school's keys encrypted.</p></div>}
      <div className={`card note ${any ? "" : "amb"}`}>
        <p>{any ? <><b>Messages go out by themselves.</b> Each one tries WhatsApp first, then SMS, then email, and moves to the next if one refuses it.</>
          : <><b>Nothing is connected, so every message waits for a tap in Messages.</b> Connect one channel and messages start going out by themselves.</>}</p>
        <p className="mut">Your keys and passwords are encrypted when saved and are never shown again, to you or to anyone else.</p>
      </div>
      {d.list.map((c) => <Channel key={c.kind} c={c} ready={d.ready} reload={both} />)}
    </>
  );
}
