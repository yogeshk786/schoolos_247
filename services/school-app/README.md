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

## Inside the school247.in website

The website runs this app itself: the screens at `/portal`, the API at `/api/portal`, the enquiry form at
`/enquiry/<school>` and parent statements at `/s/<code>`. `npm run build` in the repository root builds it.
It shares the website's Supabase database but keeps its tables in the `school_app` schema.

Set these in Vercel, then redeploy:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Supabase **Transaction pooler** connection string, without `sslmode` |
| `DATABASE_PASSWORD` | Optional. The database password on its own; it replaces any password in `DATABASE_URL` |
| `DATABASE_CA_CERT` | The text of Supabase's database CA certificate |
| `SIGNUP_CODE` | Needed to register a school |
| `PUBLIC_URL` | `https://school247.in` |
| `PLATFORM_ADMINS` | Emails of the School247 team, separated by commas. These logins get the team console |

Limits on repeated sign-in tries are counted per server instance, so they are weaker here than on one server.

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

## Roles

| Role | Can do |
|---|---|
| Owner | Everything, including fees and staff logins |
| Principal | Daily work, plus import, messages to parents, classes and the activity log |
| Office staff | Students, payments received, enquiries, attendance |
| Teacher | Own classes only: student names and attendance. No fees or phone numbers |

The server enforces this in `server/access.js`. A new route is closed to teachers until listed there.

## School247 team console

A login whose email is listed in `PLATFORM_ADMINS` is a normal school login that also sees three extra pages:
**Schools** (every school, its use, speed and problems), **Problems** (failed messages, stopped automations, slow or
crashing requests) and **Team log** (what the team did). `/team` is a sign-in page that opens straight on the console.

From Schools the team can open a school in **support view** (see it as its owner does, read-only), give an owner a
temporary password, pause or resume a school, and set its WhatsApp allowance. Pausing, password resets and support
view are written in that school's own Activity as "School247 support". The code is in `server/platform.js`.

Requests slower than `SLOW_REQUEST_MS` (default 2000) and requests that crash are kept for 30 days in `request_log`,
with ids and names in the address replaced by `:id`.

## Parent logins

Parents use `/parent`. In a student's record, staff mark the guardian as checked, then give a one-time code (valid 7 days).
The parent sets a password with their phone number and that code. A new code resets a forgotten password.
A parent sees only children whose link is checked; changing the phone number or pressing Stop access closes it.

## Live updates

Every open screen (staff, teacher, parent and the team console) asks one small question every few seconds: has anything in this school changed? The answer is a counter kept in `live_versions`. Each successful change moves it before the answer leaves the server (`server/live.js`); when a screen sees a new number it fetches its data again without reloading, and anything half typed is left alone. A hidden tab asks nothing and looks the moment it is shown again.

- `LIVE_SECONDS` (default 5, between 2 and 60): how often an active screen asks. A screen left alone for 90 seconds asks a quarter as often, and after 10 minutes a twelfth as often.
- Parents have their own counter, moved only by changes a parent can see, so staff work such as enquiries or logins does not make every parent's app fetch again.
- The same answer carries the version online (`VERCEL_GIT_COMMIT_SHA`). An open tab that is behind reloads into the new version once, when it is out of sight or resting with nothing open.
- Each look is one small request. On a host that bills per request, raise `LIVE_SECONDS` to lower the count.

## What was added for the pitch

Each of these has its own server file, its own screen file and its own test file.

| Area | Server | Screen | What it does |
|---|---|---|---|
| Timetable | `server/timetable.js` | `timetable.jsx` | The school's periods, each class's week one box at a time, a teacher's own week, the child's week for parents. A teacher cannot be in two classes at once. |
| Syllabus and lesson plans | `server/syllabus.js` | `syllabus.jsx` | Topics in order for each class and subject, a plan for each, ticked off section by section. Parents see what has been taught. |
| Staff attendance, leave, payroll | `server/staffwork.js` | `staffwork.jsx` | Daily staff attendance, leave requests, a monthly pay sheet worked out from attendance, and salary slips. Salaries are the owner's alone. |
| Expenses and budgets | `server/expenses.js` | `expenses.jsx` | A cash book by kind of spending, monthly budgets, and fees received against money spent. Salaries paid are counted by themselves. |
| Analytics | `server/analytics.js` | `analytics.jsx`, `charts.jsx` | Money, attendance, admissions and exam results over time, each class side by side, one exam analysed, and a report in words from the assistant. |
| Parent messages | `server/threads.js` | `threads.jsx` | A conversation between a parent and the school about one child. A teacher sees only their own classes and never a phone number. |
| Online tests | `server/quizzes.js` | `quizzes.jsx` | Multiple-choice tests taken once from the parent app against the clock, marked at once. The answers stay on the server until the test is handed in. |
| Store, courses and vendors | `server/store.js` | `store.jsx` | Things, clubs and courses that parents order from the app. The amount goes onto the child's fees; a vendor's sales show the school's share. |
| Online application | `server/admissions.js` | `main.jsx` | The public enquiry page can also take an application, which starts at the Applied stage. |
| Phone layout | none | `phone.jsx`, `lib.jsx` (`usePhone`) | On a phone, parents and teachers get a bar at the top, five tabs at the bottom and pop-ups that rise from the bottom; Back closes a pop-up. The office keeps its side menu. Styles are under "phones" in `styles.css` and never reach paper. |
| Home-screen app | `web/public/*.webmanifest` | `parent.jsx` | A phone can add the parent app or the staff app to its home screen. It is the same web app, not a store download. |

Not built, because each needs an account only the school's owner can open: a payment gateway (parents pay by the UPI link and the office records it), a listing in the Play Store or App Store, push notifications, and a connected WhatsApp number.

### Exams and events assistant

Parents ask "when is the maths exam?" or "is there a holiday this month?", in English or Hindi, and get an answer from the school's own dates. It knows three things and nothing else: the date sheets (Exams), the school calendar (Events) and the notices sent to parents (Notices).

- **Events** (`server/events.js`): events, holidays, meetings and trips, for the whole school or some classes. The owner and principal add, change and cancel them; everyone else looks. Parents see them with their child's papers on the Events page, and get an alert when one is added, cancelled, or its date, time, place or classes change.
- **Assistant** (`server/info.js`): the dates are written into the request as text. It has no tools, so it cannot look anything up or change anything, and no name, mark, fee or parent's phone number is sent. An exam without a date sheet is not known to it, and the Assistant page says which exams those are. It is off for parents until the school switches it on there.
- **Notices**: schools often announce a holiday as a notice and never put it on the calendar, so the assistant reads the 12 newest notices that parents can still see: until their last day, or for 45 days if they have none. Phone numbers, links, email and UPI addresses in them are taken out first, because anyone can ring the school.
- **Limits**: 30 questions a day for one parent and `INFO_DAILY_LIMIT` (default 300) for one school. Questions are counted, not kept. It uses the same AI key as Ask.
- **Phone**: `POST /api/portal/phone/info` gives a voice service (one that answers calls, such as Sarvam Voice Agents) the same dates during a call. It signs in with a key the owner makes on the Assistant page (`Authorization: Bearer …`) and sends `{ "class_name": "5-A" }`. Only the key's fingerprint is stored. The page also has the instructions to paste into the voice service. The voice service, its account and its phone number are not part of this app. Without a class it gives the dates of the whole school: the voice service asks once, as the call starts, and keeps them in a variable called `school_dates`, so no answer waits for a lookup. The Assistant page has the greeting, the instructions and the command to paste, and the steps in order.

### Upload from the school's ERP

The ERP stays. The school drops in the Excel file it makes, and fees, attendance and marks refresh here (`server/erp.js`, `erp.jsx`).

- **Reading the file** (`web/src/sheet.js`, `server/sheet.js`): .xlsx, .csv, Excel 2003 XML, and web pages saved as .xls. The heading row is found under title rows, classes such as "V-A" are understood, and total rows are skipped. A real old .xls, a PDF or a file with a password is refused with a message that says what to do.
- **Check, then save**: `POST /erp/check` changes nothing. It shows what will change, asks about anything unclear (a child missing from the fee file, what "L" means) and lists every row left out and why. `POST /erp/save` works everything out again inside one transaction.
- **Fees**: the balance in the file becomes the balance here. Receipts made in the ERP are not brought in, so "collected" counts only money taken here.
- **Marks**: go into an exam that exists or a new one. Parents see nothing until the results are published.
- **Who**: attendance and marks: the owner and the principal. Fees: the owner only. The file itself is not kept, only its name, the date and what was saved (`erp_uploads`).
- **New students** come in through Students, Import from Excel, with the same file reader. "V" goes into the school's class 5 instead of making a second class, and the preview says so.
- **Not automatic**: someone downloads the file from the ERP and drops it in.

### Charging fees to students

- **Who a fee is for** (`server/charging.js`): a class, or one section of it. A section's fee takes the place of the class's fee of the same name.
- **New students**: adding or admitting a child shows the class's fees, ticked, and charges them in the same save. The owner can untick one or change the amount and date. Office staff can charge the usual fees or leave them for the owner.
- **Not charged yet** is shown instead of ₹0 for a child nobody has charged. Fee structure counts the students a bill missed, and charges them only when the button is pressed.
- Nobody is charged twice for the same fee and period, however the charge is made.

### Enrolment numbers, photos, results and seating

- **Enrolment number** (`next_enrolment` in `server/db.js`): every student gets one when they are admitted, from the database itself, and it never changes. `26 0137 4` is the school year they joined (April to March), their turn in that year, and a Luhn check digit. Students who were there before get theirs in the order they joined, the first time the app starts after the update. A school's own register number stays separate and optional (`admission_no`).
- **Photo** (`POST /students/:id/photo` in `server/files.js`): cut to passport shape in the browser, one for each student, under 400 KB. Seen by the office, the child's own teachers and their own parents.
- **Results on the student's page** (`server/performance.js`, `performance.jsx`): each exam with place and class average, each subject over all exams, and online tests. A paper missed counts as zero, as on the report card; the exam analysis now uses the same rule.
- **Seating** (`server/seating.js`, `seating.jsx`): rooms are described once; a plan keeps classmates apart as far as the numbers allow, and any two seats can be changed by hand. The room and seat are printed on the hall ticket and shown to the parent.
- **Many people at once**: photos in lists are fetched four at a time and only near the screen (`Photo` in `performance.jsx`). The database steps leave a fingerprint in `setup_done`, so a new copy of the app starts without repeating them (`openPostgres` in `server/db.js`).
- **Picking instead of typing** (`pick.jsx`, `GET /lists`): every box that asks for a class, section or subject is a list. A subject used once is in the list from then on.
