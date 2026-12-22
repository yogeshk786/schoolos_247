# School247 demo service

A self-contained service for showing School247 to school owners: admissions, fees and receipts,
attendance, and a preview of parent messages. It runs separately from the marketing website.

**Demo only.** WhatsApp sending is simulated, there are no user accounts, and there is one school per database.

## Run

Needs Node 22.13 or newer. There are no packages to install.

```
npm start
```

Open http://127.0.0.1:4247. Data is kept in `data/demo.db` (SQLite). Tests: `npm test`.

## Run with Docker

```
docker build -t school247-demo .
docker run -p 4247:4247 -e DEMO_PASSWORD=choose-one -v school247-demo:/app/data school247-demo
```

## Settings

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Address to listen on. Any public address requires `DEMO_PASSWORD`. |
| `PORT` | `4247` | Port |
| `DEMO_PASSWORD` | none | Password asked by the browser (any user name). |
| `DB_PATH` | `data/demo.db` | SQLite file |
| `SCHOOL_TZ` | `Asia/Kolkata` | Time zone for "today" |

Put it behind HTTPS when hosted: the password is otherwise sent unprotected.
It needs a long-running server with a persistent disk, so it will not run on serverless hosting as it is.

## API

All bodies are JSON.

| Method and path | Purpose |
|---|---|
| `GET /health` | Health check, no password |
| `GET /api/state` | School, students, today's attendance, enquiries, messages |
| `PUT /api/school` | `{name, lang}` with `lang` `en` or `hi` |
| `POST /api/students/import` | `{rows}`: pasted CSV or Excel rows; replaces students |
| `POST /api/students/:id/payments` | `{amount, mode, ref}`; issues a receipt |
| `POST /api/messages/preview` | `{type, ids}`; `type` is `reminder`, `absent` or `enquiry` |
| `POST /api/messages` | Same body; records the approved messages as sent |
| `POST /api/attendance` | `{cls, records: {studentId: true or false}}` |
| `POST /api/leads` | `{child, cls, parent, phone, source}` |
| `POST /api/leads/:id/advance` | Next admission stage; the last one creates a student |
| `POST /api/reset` | Restore sample data |
