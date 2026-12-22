# School247 app

The School247 MVP: student records, fee structure, payments and receipts, pending fees, WhatsApp
messages with owner approval, admission enquiries and attendance. Each school sees only its own data.
It runs separately from the marketing website.

## Run on your computer

Needs Node 22.13 or newer.

```
npm install
npm run build
npm start
```

Open http://127.0.0.1:4300 and register a school. With no `DATABASE_URL` the data is kept in `data/`.
Tests: `npm test`.

## Host it

It needs a server that stays running (Render, Railway, a VPS), not serverless hosting, and a PostgreSQL database.
Build from this folder with the Dockerfile.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (required in production). With Supabase use the direct or **session** connection, port 5432, not the transaction pooler. |
| `DATABASE_SSL_CA` | Path to the database's CA certificate, if your provider needs one |
| `SIGNUP_CODE` | Required to register a school in production. Without it, sign up is closed. |
| `PUBLIC_URL` | The app's address, for example `https://app.school247.in`. Used in links sent to parents. |
| `TRUST_PROXY` | Number of proxies in front of the app (the Dockerfile sets 1) |

Tables are created on start, in their own `school_app` schema. Use a database separate from the website's,
and turn on backups.

## WhatsApp

**By default** the app prepares each message and you send it from the school's own WhatsApp with one tap.
This needs no account or fees.

**Automatic sending** uses the WhatsApp Business Cloud API. Set `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, and an
approved template name for each of `WHATSAPP_TEMPLATE_REMINDER`, `_RECEIPT`, `_ABSENT`, `_ENQUIRY`
(`WHATSAPP_TEMPLATE_LANG` defaults to `en`). Each template needs one body variable, which receives the message.
Meta may not approve a template that is only a variable, in which case the templates need fixed wording and
`server/whatsapp.js` needs matching variables. This path has not been tried against a real account. A business
provider other than Meta needs its own version of that file. These variables apply to every school on the server.

## Not included

Online payment gateway (parents get a UPI button and the school records the payment), password reset by email,
exams, parent and teacher apps, and AI features.
