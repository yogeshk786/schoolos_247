/*
 * Tables live in their own schema so that Supabase's public REST API cannot reach them.
 * Every query names the schema itself: a pooled connection does not keep session settings.
 */
import { createHash } from "node:crypto";

export const SCHEMA = "school_app";

const TABLES = `
CREATE TABLE IF NOT EXISTS schools (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, lang TEXT NOT NULL DEFAULT 'en',
  phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', upi_id TEXT NOT NULL DEFAULT '',
  receipt_last INTEGER NOT NULL DEFAULT 1000);
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE, role TEXT NOT NULL CHECK (role IN ('owner','staff')), password_hash TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS students (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL, cls TEXT NOT NULL,
  parent TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', admission_no TEXT NOT NULL DEFAULT '',
  discount_percent INTEGER NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
  active BOOLEAN NOT NULL DEFAULT TRUE, share_token TEXT NOT NULL UNIQUE);
CREATE INDEX IF NOT EXISTS students_school ON students (school_id, cls);
CREATE TABLE IF NOT EXISTS fee_plans (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), cls TEXT NOT NULL, name TEXT NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly','quarterly','annual')), amount INTEGER NOT NULL CHECK (amount > 0),
  UNIQUE (school_id, cls, name));
CREATE TABLE IF NOT EXISTS dues (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER NOT NULL REFERENCES students(id),
  plan_id INTEGER REFERENCES fee_plans(id) ON DELETE SET NULL, key TEXT NOT NULL, title TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0), discount INTEGER NOT NULL DEFAULT 0, due_date TEXT NOT NULL,
  UNIQUE (student_id, key));
CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER NOT NULL REFERENCES students(id),
  receipt_no INTEGER NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), mode TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL, recorded_by INTEGER REFERENCES users(id), cancelled_reason TEXT, UNIQUE (school_id, receipt_no));
CREATE TABLE IF NOT EXISTS leads (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), child TEXT NOT NULL, cls TEXT NOT NULL,
  parent TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','visit','admitted','lost')), created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER REFERENCES students(id),
  lead_id INTEGER REFERENCES leads(id), kind TEXT NOT NULL, recipient TEXT NOT NULL, phone TEXT NOT NULL,
  body TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('ready','sent','failed')), error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), approved_by INTEGER REFERENCES users(id));
CREATE TABLE IF NOT EXISTS attendance (
  school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER NOT NULL REFERENCES students(id),
  date TEXT NOT NULL, present BOOLEAN NOT NULL, PRIMARY KEY (student_id, date));
CREATE TABLE IF NOT EXISTS classes (
  school_id INTEGER NOT NULL REFERENCES schools(id), cls TEXT NOT NULL, section TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (school_id, cls, section));
CREATE TABLE IF NOT EXISTS subjects (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL, UNIQUE (school_id, name));
CREATE TABLE IF NOT EXISTS teacher_classes (
  school_id INTEGER NOT NULL REFERENCES schools(id), user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cls TEXT NOT NULL, section TEXT NOT NULL DEFAULT '', PRIMARY KEY (user_id, cls, section));
CREATE TABLE IF NOT EXISTS guardians (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS guardians_phone ON guardians (school_id, phone);
CREATE TABLE IF NOT EXISTS student_guardians (
  school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  guardian_id INTEGER NOT NULL REFERENCES guardians(id), relation TEXT NOT NULL DEFAULT '', is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at TIMESTAMPTZ, verified_by INTEGER REFERENCES users(id), PRIMARY KEY (student_id, guardian_id));
CREATE TABLE IF NOT EXISTS audit_events (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), user_id INTEGER NOT NULL REFERENCES users(id),
  action TEXT NOT NULL, entity TEXT NOT NULL, entity_id INTEGER, detail TEXT NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS audit_school ON audit_events (school_id, id);
CREATE TABLE IF NOT EXISTS lead_events (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id), kind TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS leave_requests (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER NOT NULL REFERENCES students(id),
  from_date TEXT NOT NULL, to_date TEXT NOT NULL, reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','clarify')),
  decision_note TEXT NOT NULL DEFAULT '', created_by INTEGER REFERENCES users(id), decided_by INTEGER REFERENCES users(id),
  decided_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS adjustments (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER NOT NULL REFERENCES students(id),
  due_id INTEGER NOT NULL REFERENCES dues(id), kind TEXT NOT NULL CHECK (kind IN ('waiver','charge')),
  amount INTEGER NOT NULL CHECK (amount > 0), reason TEXT NOT NULL, created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS notices (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), title TEXT NOT NULL, body TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT '', expires_on TEXT NOT NULL DEFAULT '', created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), withdrawn BOOLEAN NOT NULL DEFAULT FALSE);
/* Parents sign in separately from staff. An account belongs to one guardian of one school. */
CREATE TABLE IF NOT EXISTS parent_accounts (
  guardian_id INTEGER PRIMARY KEY REFERENCES guardians(id) ON DELETE CASCADE, school_id INTEGER NOT NULL REFERENCES schools(id),
  password_hash TEXT NOT NULL DEFAULT '', code_hash TEXT NOT NULL DEFAULT '', code_expires TIMESTAMPTZ, code_tries INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS parent_sessions (
  token_hash TEXT PRIMARY KEY, guardian_id INTEGER NOT NULL REFERENCES parent_accounts(guardian_id) ON DELETE CASCADE, expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS homework (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), cls TEXT NOT NULL, section TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL, title TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', due_date TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), withdrawn BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS exams (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL, cls TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT '', date TEXT NOT NULL, published_at TIMESTAMPTZ, published_by INTEGER REFERENCES users(id));
CREATE TABLE IF NOT EXISTS exam_subjects (
  school_id INTEGER NOT NULL REFERENCES schools(id), exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  subject TEXT NOT NULL, max_marks INTEGER NOT NULL CHECK (max_marks > 0), PRIMARY KEY (exam_id, subject));
CREATE TABLE IF NOT EXISTS marks (
  school_id INTEGER NOT NULL REFERENCES schools(id), exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id), subject TEXT NOT NULL, score DOUBLE PRECISION,
  absent BOOLEAN NOT NULL DEFAULT FALSE, PRIMARY KEY (exam_id, student_id, subject));
CREATE TABLE IF NOT EXISTS subject_teachers (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), cls TEXT NOT NULL, section TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, UNIQUE (school_id, cls, section, subject));
CREATE TABLE IF NOT EXISTS channels (
  school_id INTEGER NOT NULL REFERENCES schools(id), kind TEXT NOT NULL CHECK (kind IN ('whatsapp','sms','email')), enabled BOOLEAN NOT NULL DEFAULT TRUE,
  settings TEXT NOT NULL DEFAULT '{}', secrets TEXT NOT NULL DEFAULT '', hook TEXT NOT NULL DEFAULT '', updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, kind));
CREATE TABLE IF NOT EXISTS optouts (phone TEXT PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS automations (
  school_id INTEGER NOT NULL REFERENCES schools(id), key TEXT NOT NULL, enabled BOOLEAN NOT NULL DEFAULT FALSE, PRIMARY KEY (school_id, key));
CREATE TABLE IF NOT EXISTS automation_runs (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), key TEXT NOT NULL, day TEXT NOT NULL,
  ran_at TIMESTAMPTZ NOT NULL DEFAULT now(), count INTEGER NOT NULL DEFAULT 0, result TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS automation_runs_school ON automation_runs (school_id, id);
CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), guardian_id INTEGER NOT NULL REFERENCES guardians(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id), kind TEXT NOT NULL, title TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), read_at TIMESTAMPTZ);
CREATE INDEX IF NOT EXISTS notifications_guardian ON notifications (guardian_id, id);
/* School247's own records, across all schools: what its team did, requests that were slow or failed, and how fast each school's requests are. */
CREATE TABLE IF NOT EXISTS platform_events (
  id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), action TEXT NOT NULL, school_id INTEGER REFERENCES schools(id),
  detail TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS request_log (
  id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), method TEXT NOT NULL, path TEXT NOT NULL, status INTEGER NOT NULL,
  ms INTEGER NOT NULL, school_id INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS request_log_school ON request_log (school_id, at);
CREATE TABLE IF NOT EXISTS request_stats (
  day TEXT NOT NULL, school_id INTEGER NOT NULL DEFAULT 0, n INTEGER NOT NULL DEFAULT 0, ms BIGINT NOT NULL DEFAULT 0,
  slow INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, school_id));
/* One row per school: how many times anything changed, and how many of those changes parents can see. Open screens watch these numbers. */
CREATE TABLE IF NOT EXISTS live_versions (school_id INTEGER PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, parent_version INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS platform_notes (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '', at TIMESTAMPTZ NOT NULL DEFAULT now());
/* Small files kept with a record: a student's documents, a medical note on a leave request, a sheet with homework or a notice. */
CREATE TABLE IF NOT EXISTS files (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), kind TEXT NOT NULL CHECK (kind IN ('student','leave','homework','notice')),
  ref_id INTEGER NOT NULL, label TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data BYTEA NOT NULL,
  uploaded_by INTEGER REFERENCES users(id), guardian_id INTEGER REFERENCES guardians(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS files_ref ON files (school_id, kind, ref_id);
/* Transport: a route has a fee, and a student may be on one route. */
CREATE TABLE IF NOT EXISTS routes (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL, stops TEXT NOT NULL DEFAULT '',
  fee INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0), vehicle TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT TRUE, UNIQUE (school_id, name));
/* Bonafide, character and transfer certificates, numbered by kind. */
CREATE TABLE IF NOT EXISTS certificates (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER NOT NULL REFERENCES students(id),
  kind TEXT NOT NULL CHECK (kind IN ('bonafide','character','transfer')), serial INTEGER NOT NULL, issued_on TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}', issued_by INTEGER REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (school_id, kind, serial));
/* The school's periods through the day, and the subject and teacher each class has in each one. Days run Monday (1) to Saturday (6). */
CREATE TABLE IF NOT EXISTS periods (
  school_id INTEGER NOT NULL REFERENCES schools(id), slot INTEGER NOT NULL, label TEXT NOT NULL, starts TEXT NOT NULL DEFAULT '', ends TEXT NOT NULL DEFAULT '',
  is_break BOOLEAN NOT NULL DEFAULT FALSE, PRIMARY KEY (school_id, slot));
CREATE TABLE IF NOT EXISTS timetable (
  school_id INTEGER NOT NULL REFERENCES schools(id), cls TEXT NOT NULL, section TEXT NOT NULL DEFAULT '', day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 6),
  period INTEGER NOT NULL, subject TEXT NOT NULL, user_id INTEGER REFERENCES users(id), PRIMARY KEY (school_id, cls, section, day, period));
CREATE INDEX IF NOT EXISTS timetable_teacher ON timetable (school_id, user_id, day, period);
/* What each class is to be taught in each subject, in order, with the lesson plan, and when each section finished it. */
CREATE TABLE IF NOT EXISTS topics (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), cls TEXT NOT NULL, subject TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL, plan TEXT NOT NULL DEFAULT '', planned_for TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS topics_class ON topics (school_id, cls, subject);
CREATE TABLE IF NOT EXISTS topic_done (
  topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE, section TEXT NOT NULL DEFAULT '', school_id INTEGER NOT NULL REFERENCES schools(id),
  done_on TEXT NOT NULL, user_id INTEGER REFERENCES users(id), PRIMARY KEY (topic_id, section));
/* Staff at work: who came in each day, the leave they asked for, and each month's salary. */
CREATE TABLE IF NOT EXISTS staff_attendance (
  school_id INTEGER NOT NULL REFERENCES schools(id), user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('present','absent','half','leave')), PRIMARY KEY (user_id, date));
CREATE INDEX IF NOT EXISTS staff_attendance_day ON staff_attendance (school_id, date);
CREATE TABLE IF NOT EXISTS staff_leave (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), user_id INTEGER NOT NULL REFERENCES users(id), from_date TEXT NOT NULL, to_date TEXT NOT NULL,
  reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')), note TEXT NOT NULL DEFAULT '',
  decided_by INTEGER REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS payroll (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), user_id INTEGER NOT NULL REFERENCES users(id), month TEXT NOT NULL,
  salary INTEGER NOT NULL, unpaid_days REAL NOT NULL DEFAULT 0, deduction INTEGER NOT NULL DEFAULT 0, bonus INTEGER NOT NULL DEFAULT 0, net INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '', paid_on TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (user_id, month));
/* Money going out, and a monthly limit for each kind of spending. A wrong entry is cancelled with a reason, never deleted. */
CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), date TEXT NOT NULL, category TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
  paid_to TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'Cash', note TEXT NOT NULL DEFAULT '', user_id INTEGER REFERENCES users(id), cancelled_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS expenses_month ON expenses (school_id, date);
CREATE TABLE IF NOT EXISTS budgets (school_id INTEGER NOT NULL REFERENCES schools(id), category TEXT NOT NULL, monthly INTEGER NOT NULL, PRIMARY KEY (school_id, category));
/* Conversations between a parent and the school about one child. */
CREATE TABLE IF NOT EXISTS threads (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER NOT NULL REFERENCES students(id), guardian_id INTEGER NOT NULL REFERENCES guardians(id),
  subject TEXT NOT NULL, closed BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS threads_school ON threads (school_id, last_at);
CREATE TABLE IF NOT EXISTS thread_messages (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE, from_parent BOOLEAN NOT NULL,
  user_id INTEGER REFERENCES users(id), body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), seen_at TIMESTAMPTZ);
CREATE INDEX IF NOT EXISTS thread_messages_thread ON thread_messages (thread_id, id);
/* Online tests: the test, its questions (the choices are kept as a list), and each student's one attempt. */
CREATE TABLE IF NOT EXISTS quizzes (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), cls TEXT NOT NULL, section TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL, title TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 20, closes_on TEXT NOT NULL DEFAULT '', published_at TIMESTAMPTZ, closed BOOLEAN NOT NULL DEFAULT FALSE, user_id INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS quiz_questions (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
  question TEXT NOT NULL, options TEXT NOT NULL, answer INTEGER NOT NULL, marks INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS quiz_attempts (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE, student_id INTEGER NOT NULL REFERENCES students(id),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(), submitted_at TIMESTAMPTZ, answers TEXT NOT NULL DEFAULT '[]', score INTEGER NOT NULL DEFAULT 0, late BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (quiz_id, student_id));
/* The school store: who supplies, what is sold, and each order with its lines as they were on the day. */
CREATE TABLE IF NOT EXISTS vendors (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
  commission INTEGER NOT NULL DEFAULT 0 CHECK (commission BETWEEN 0 AND 100), active BOOLEAN NOT NULL DEFAULT TRUE);
CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), kind TEXT NOT NULL CHECK (kind IN ('item','course','service')), name TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '', price INTEGER NOT NULL CHECK (price >= 0), classes TEXT NOT NULL DEFAULT '', vendor_id INTEGER REFERENCES vendors(id),
  active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), student_id INTEGER NOT NULL REFERENCES students(id), guardian_id INTEGER REFERENCES guardians(id),
  user_id INTEGER REFERENCES users(id), status TEXT NOT NULL DEFAULT 'placed' CHECK (status IN ('placed','ready','delivered','cancelled')), total INTEGER NOT NULL DEFAULT 0,
  due_id INTEGER REFERENCES dues(id), note TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS orders_school ON orders (school_id, created_at);
CREATE TABLE IF NOT EXISTS order_lines (
  school_id INTEGER NOT NULL REFERENCES schools(id), order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL, kind TEXT NOT NULL, qty INTEGER NOT NULL CHECK (qty > 0), price INTEGER NOT NULL, vendor_id INTEGER REFERENCES vendors(id), commission INTEGER NOT NULL DEFAULT 0);
/* Which version of the steps in this file the database has been through. */
CREATE TABLE IF NOT EXISTS setup_done (id INTEGER PRIMARY KEY CHECK (id = 1), stamp TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now());
/* Enrolment numbers: how many have been given in each school year. The numbers themselves are made by next_enrolment, further down. */
CREATE TABLE IF NOT EXISTS enrolment_counters (school_id INTEGER NOT NULL REFERENCES schools(id), year INTEGER NOT NULL, last INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (school_id, year));
/* Exam seating: the school's rooms, each plan with its rooms as they were on the day, and who sits where. Row 1 is the front row. */
CREATE TABLE IF NOT EXISTS exam_rooms (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL, rows INTEGER NOT NULL, cols INTEGER NOT NULL, per_desk INTEGER NOT NULL DEFAULT 1,
  door TEXT NOT NULL DEFAULT 'right', missing TEXT NOT NULL DEFAULT '[]', active BOOLEAN NOT NULL DEFAULT TRUE);
CREATE TABLE IF NOT EXISTS seating_plans (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), title TEXT NOT NULL, created_by INTEGER REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS seating_exams (
  school_id INTEGER NOT NULL REFERENCES schools(id), plan_id INTEGER NOT NULL REFERENCES seating_plans(id) ON DELETE CASCADE, exam_id INTEGER PRIMARY KEY REFERENCES exams(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS seating_plan_rooms (
  school_id INTEGER NOT NULL REFERENCES schools(id), plan_id INTEGER NOT NULL REFERENCES seating_plans(id) ON DELETE CASCADE, room_id INTEGER NOT NULL REFERENCES exam_rooms(id), seq INTEGER NOT NULL,
  name TEXT NOT NULL, rows INTEGER NOT NULL, cols INTEGER NOT NULL, per_desk INTEGER NOT NULL, door TEXT NOT NULL, missing TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (plan_id, room_id));
CREATE TABLE IF NOT EXISTS seating_seats (
  school_id INTEGER NOT NULL REFERENCES schools(id), plan_id INTEGER NOT NULL REFERENCES seating_plans(id) ON DELETE CASCADE, room_id INTEGER NOT NULL, row_no INTEGER NOT NULL, pos INTEGER NOT NULL,
  student_id INTEGER NOT NULL REFERENCES students(id), PRIMARY KEY (plan_id, room_id, row_no, pos), UNIQUE (plan_id, student_id));
/* The school calendar: events, holidays and meetings. An empty audience means the whole school. */
CREATE TABLE IF NOT EXISTS school_events (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'Event', starts_on TEXT NOT NULL, ends_on TEXT NOT NULL,
  start_time TEXT NOT NULL DEFAULT '', end_time TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '', audience TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), withdrawn BOOLEAN NOT NULL DEFAULT FALSE);
CREATE INDEX IF NOT EXISTS school_events_when ON school_events (school_id, ends_on);
/* The exams and events assistant: whether parents may use it, and the fingerprint of the key a phone service signs in with. */
CREATE TABLE IF NOT EXISTS info_desk (
  school_id INTEGER PRIMARY KEY REFERENCES schools(id), parents_on BOOLEAN NOT NULL DEFAULT FALSE, phone_hash TEXT NOT NULL DEFAULT '', phone_made_at TIMESTAMPTZ, phone_used_at TIMESTAMPTZ);
/* How many questions it answered each day. who is a guardian, or 0 for the school itself. The questions are not kept. */
CREATE TABLE IF NOT EXISTS info_usage (
  school_id INTEGER NOT NULL REFERENCES schools(id), day TEXT NOT NULL, who INTEGER NOT NULL DEFAULT 0, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (school_id, day, who));
/* Uploads from the school's ERP: each one, and for fees what the file last said about each child and how much they had paid here by then. */
CREATE TABLE IF NOT EXISTS erp_uploads (
  id SERIAL PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), user_id INTEGER REFERENCES users(id), kind TEXT NOT NULL, file TEXT NOT NULL DEFAULT '',
  said TEXT NOT NULL DEFAULT '', at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS erp_uploads_school ON erp_uploads (school_id, id);
CREATE TABLE IF NOT EXISTS erp_fees (
  student_id INTEGER PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE, school_id INTEGER NOT NULL REFERENCES schools(id), pending INTEGER NOT NULL,
  paid INTEGER NOT NULL DEFAULT 0, waived INTEGER NOT NULL DEFAULT 0, at TIMESTAMPTZ NOT NULL DEFAULT now());
/* Which parent has opened which notice. */
CREATE TABLE IF NOT EXISTS notice_reads (
  notice_id INTEGER NOT NULL REFERENCES notices(id) ON DELETE CASCADE, guardian_id INTEGER NOT NULL REFERENCES guardians(id) ON DELETE CASCADE,
  school_id INTEGER NOT NULL REFERENCES schools(id), read_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (notice_id, guardian_id));
`;

/* Changes to tables that already exist. Each is safe to run again. */
const UPGRADES = `
ALTER TABLE schools ADD COLUMN IF NOT EXISTS academic_year TEXT NOT NULL DEFAULT '';
ALTER TABLE schools ADD COLUMN IF NOT EXISTS result_rule TEXT NOT NULL DEFAULT '20,30,50,33';
ALTER TABLE exams ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT '';
ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS failed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE optouts ADD COLUMN IF NOT EXISTS school_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS message_allowance INTEGER;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;
ALTER TABLE students ADD COLUMN IF NOT EXISTS medical TEXT NOT NULL DEFAULT '';
ALTER TABLE students ADD COLUMN IF NOT EXISTS admitted_on TEXT NOT NULL DEFAULT '';
ALTER TABLE students ADD COLUMN IF NOT EXISTS route_id INTEGER REFERENCES ${SCHEMA}.routes(id);
ALTER TABLE schools ADD COLUMN IF NOT EXISTS sibling_discount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS qualification TEXT NOT NULL DEFAULT '';
ALTER TABLE classes ADD COLUMN IF NOT EXISTS capacity INTEGER NOT NULL DEFAULT 0;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS admission_prefix TEXT NOT NULL DEFAULT '';
ALTER TABLE schools ADD COLUMN IF NOT EXISTS admission_last INTEGER NOT NULL DEFAULT 0;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS attendance_minimum INTEGER NOT NULL DEFAULT 75;
ALTER TABLE notices ADD COLUMN IF NOT EXISTS urgent BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS suspended_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS support_school INTEGER REFERENCES ${SCHEMA}.schools(id);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS billed BOOLEAN NOT NULL DEFAULT FALSE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${SCHEMA}.optouts'::regclass AND contype = 'p' AND pg_get_constraintdef(oid) NOT LIKE '%school_id%') THEN
    ALTER TABLE ${SCHEMA}.optouts DROP CONSTRAINT optouts_pkey;
    ALTER TABLE ${SCHEMA}.optouts ADD PRIMARY KEY (phone, school_id);
  END IF;
END $$;
ALTER TABLE students ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS vars TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS tried TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS next_try TIMESTAMPTZ;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS provider_id TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${SCHEMA}.messages'::regclass AND pg_get_constraintdef(oid) LIKE '%queued%') THEN
    ALTER TABLE ${SCHEMA}.messages DROP CONSTRAINT IF EXISTS messages_status_check;
    ALTER TABLE ${SCHEMA}.messages ADD CONSTRAINT messages_status_check CHECK (status IN ('ready','queued','sent','failed','skipped'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS messages_queue ON messages (next_try) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS messages_provider ON messages (provider_id) WHERE provider_id <> '';
CREATE INDEX IF NOT EXISTS messages_billed ON messages (school_id, sent_at) WHERE billed;
ALTER TABLE exam_subjects ADD COLUMN IF NOT EXISTS paper_date TEXT NOT NULL DEFAULT '';
ALTER TABLE exam_subjects ADD COLUMN IF NOT EXISTS start_time TEXT NOT NULL DEFAULT '';
ALTER TABLE exam_subjects ADD COLUMN IF NOT EXISTS end_time TEXT NOT NULL DEFAULT '';
ALTER TABLE students ADD COLUMN IF NOT EXISTS section TEXT NOT NULL DEFAULT '';
ALTER TABLE students ADD COLUMN IF NOT EXISTS emergency_phone TEXT NOT NULL DEFAULT '';
ALTER TABLE students ADD COLUMN IF NOT EXISTS dob TEXT NOT NULL DEFAULT '';
ALTER TABLE students ADD COLUMN IF NOT EXISTS status TEXT;
UPDATE students SET status = CASE WHEN active THEN 'active' ELSE 'withdrawn' END WHERE status IS NULL;
ALTER TABLE students ALTER COLUMN status SET DEFAULT 'active';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${SCHEMA}.users'::regclass AND pg_get_constraintdef(oid) LIKE '%teacher%') THEN
    ALTER TABLE ${SCHEMA}.users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE ${SCHEMA}.users ADD CONSTRAINT users_role_check CHECK (role IN ('owner','principal','staff','teacher'));
  END IF;
END $$;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS attendance_cutoff TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS salary INTEGER NOT NULL DEFAULT 0;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS dob TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS previous_school TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS applied_online BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS owner_id INTEGER REFERENCES ${SCHEMA}.users(id);
ALTER TABLE leads ADD COLUMN IF NOT EXISTS follow_up TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS lost_reason TEXT NOT NULL DEFAULT '';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${SCHEMA}.leads'::regclass AND pg_get_constraintdef(oid) LIKE '%offered%') THEN
    ALTER TABLE ${SCHEMA}.leads DROP CONSTRAINT IF EXISTS leads_status_check;
    ALTER TABLE ${SCHEMA}.leads ADD CONSTRAINT leads_status_check
      CHECK (status IN ('new','contacted','visit','applied','documents','offered','admitted','lost'));
  END IF;
END $$;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS status TEXT;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS reason TEXT NOT NULL DEFAULT '';
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS marked_by INTEGER REFERENCES ${SCHEMA}.users(id);
UPDATE attendance SET status = CASE WHEN present THEN 'present' ELSE 'absent' END WHERE status IS NULL;
ALTER TABLE attendance ALTER COLUMN status SET DEFAULT 'present';
ALTER TABLE dues ADD COLUMN IF NOT EXISTS waived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS grade_scale TEXT NOT NULL DEFAULT 'A1:91, A2:81, B1:71, B2:61, C1:51, C2:41, D:33, E:0';
ALTER TABLE leave_requests ADD COLUMN IF NOT EXISTS guardian_id INTEGER REFERENCES ${SCHEMA}.guardians(id);
/* A parent's actions are logged too, and a parent is not a user. */
ALTER TABLE audit_events ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS guardian_id INTEGER;
/* Students added before guardians were their own records. */
DO $$ DECLARE s RECORD; g INTEGER; BEGIN
  FOR s IN SELECT * FROM students st WHERE NOT EXISTS (SELECT 1 FROM student_guardians l WHERE l.student_id = st.id) ORDER BY st.id LOOP
    g := NULL;
    IF s.phone <> '' THEN
      SELECT id INTO g FROM guardians WHERE school_id = s.school_id AND phone = s.phone AND lower(name) = lower(s.parent) LIMIT 1;
    END IF;
    IF g IS NULL THEN INSERT INTO guardians (school_id, name, phone) VALUES (s.school_id, s.parent, s.phone) RETURNING id INTO g; END IF;
    INSERT INTO student_guardians (school_id, student_id, guardian_id, is_primary) VALUES (s.school_id, s.id, g, TRUE);
  END LOOP;
END $$;
/* A student's photo is a file of its own kind, one for each student. */
ALTER TABLE students ADD COLUMN IF NOT EXISTS photo_id INTEGER REFERENCES ${SCHEMA}.files(id) ON DELETE SET NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${SCHEMA}.files'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%photo%') THEN
    ALTER TABLE ${SCHEMA}.files DROP CONSTRAINT IF EXISTS files_kind_check;
    ALTER TABLE ${SCHEMA}.files ADD CONSTRAINT files_kind_check CHECK (kind IN ('student','leave','homework','notice','photo'));
  END IF;
END $$;
/*
 * Enrolment numbers. Every student gets one, made here and nowhere else, and it never changes:
 *   26 0137 4  =  the school year they joined (April 2026 to March 2027), their turn in that year, and a check digit.
 * The check digit (Luhn, as on bank cards) catches any one wrong digit and nearly any two swapped, so a slip rarely turns into another student's number.
 * Turns are counted by the two digits that are printed, so a joining date mistyped as 1926 or 0026 still cannot repeat a number given in 2026.
 * This also runs when the app starts, so a date it cannot read counts as today and never stops the app from opening.
 */
ALTER TABLE students ADD COLUMN IF NOT EXISTS enrolment_no TEXT NOT NULL DEFAULT '';
CREATE OR REPLACE FUNCTION ${SCHEMA}.next_enrolment(p_school INTEGER, p_joined TEXT) RETURNS TEXT LANGUAGE plpgsql SET search_path = ${SCHEMA} AS $$
DECLARE
  joined TEXT := CASE WHEN p_joined ~ '^[0-9][0-9][0-9][0-9]-(0[1-9]|1[0-2])-' THEN p_joined ELSE to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') END;
  school_year INTEGER := (substr(joined, 1, 4)::int - CASE WHEN substr(joined, 6, 2)::int < 4 THEN 1 ELSE 0 END + 100) % 100;
  turn INTEGER;
  body TEXT;
  digit INTEGER;
  total INTEGER := 0;
BEGIN
  INSERT INTO enrolment_counters AS c (school_id, year, last) VALUES (p_school, school_year, 1)
    ON CONFLICT (school_id, year) DO UPDATE SET last = c.last + 1 RETURNING c.last INTO turn;
  body := lpad(school_year::text, 2, '0') || lpad(turn::text, GREATEST(4, length(turn::text)), '0');
  FOR i IN 1..length(body) LOOP
    digit := substr(body, length(body) - i + 1, 1)::int;
    IF i % 2 = 1 THEN digit := digit * 2; IF digit > 9 THEN digit := digit - 9; END IF; END IF;
    total := total + digit;
  END LOOP;
  RETURN body || ((10 - total % 10) % 10)::text;
END $$;
/* Students who were here before numbers began get theirs in the order they joined. An applicant gets one when they are admitted. */
DO $$ DECLARE s RECORD; BEGIN
  FOR s IN SELECT id, school_id, admitted_on FROM students WHERE enrolment_no = '' AND status <> 'applicant' ORDER BY school_id, (admitted_on = ''), admitted_on, id LOOP
    UPDATE students SET enrolment_no = next_enrolment(s.school_id, s.admitted_on) WHERE id = s.id;
  END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS students_enrolment ON students (school_id, enrolment_no) WHERE enrolment_no <> '';
/* A fee can be for one section of a class. One saved as "2-A" before that was possible reached nobody: it now means section A of class 2. */
ALTER TABLE fee_plans ADD COLUMN IF NOT EXISTS section TEXT NOT NULL DEFAULT '';
ALTER TABLE fee_plans DROP CONSTRAINT IF EXISTS fee_plans_school_id_cls_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS fee_plans_one ON fee_plans (school_id, cls, section, name);
DO $$ DECLARE p RECORD; BEGIN
  FOR p IN SELECT DISTINCT ON (f.id) f.id, s.cls, s.section FROM fee_plans f JOIN students s ON s.school_id = f.school_id AND s.section <> '' AND lower(f.cls) = lower(s.cls || '-' || s.section)
    WHERE f.section = '' AND NOT EXISTS (SELECT 1 FROM students x WHERE x.school_id = f.school_id AND lower(x.cls) = lower(f.cls)) ORDER BY f.id LOOP
    BEGIN UPDATE fee_plans SET cls = p.cls, section = p.section WHERE id = p.id; EXCEPTION WHEN unique_violation THEN NULL; END;
  END LOOP;
END $$;
`;

const TABLE_NAMES = ["schools", "users", "sessions", "students", "fee_plans", "dues", "payments", "leads", "messages", "attendance",
  "classes", "subjects", "teacher_classes", "guardians", "student_guardians", "audit_events",
  "lead_events", "leave_requests", "adjustments", "notices",
  "parent_accounts", "parent_sessions", "homework", "exams", "exam_subjects", "marks", "notifications", "subject_teachers", "automations", "automation_runs", "optouts", "channels",
  "platform_events", "request_log", "request_stats", "platform_notes", "files", "notice_reads", "routes", "certificates", "live_versions",
  "periods", "timetable", "topics", "topic_done", "staff_attendance", "staff_leave", "payroll", "expenses", "budgets", "threads", "thread_messages", "quizzes", "quiz_questions", "quiz_attempts", "vendors", "products", "orders", "order_lines",
  "enrolment_counters", "exam_rooms", "seating_plans", "seating_exams", "seating_plan_rooms", "seating_seats", "school_events", "info_desk", "info_usage", "erp_uploads", "erp_fees", "setup_done"];

const TABLE_REF = new RegExp(`\\b(FROM|JOIN|INTO|UPDATE) (${TABLE_NAMES.join("|")})\\b`, "g");
export const qualify = (sql) => sql.replace(TABLE_REF, `$1 ${SCHEMA}.$2`);

/* One statement string runs as one transaction, so SET LOCAL and the lock cover all of it. */
const STEPS = `
SELECT pg_advisory_xact_lock(247);
CREATE SCHEMA IF NOT EXISTS ${SCHEMA};
SET LOCAL search_path TO ${SCHEMA};
${TABLES}
${UPGRADES}
${TABLE_NAMES.map((t) => `ALTER TABLE ${SCHEMA}.${t} ENABLE ROW LEVEL SECURITY;`).join("\n")}
`;
/* The steps leave their own fingerprint behind. When many people arrive at once the host starts several copies of the app, and each used to
   run every step in turn, one waiting for the other. Now a copy that finds this fingerprint starts at once. Any change to the steps changes it. */
const STAMP = createHash("sha256").update(STEPS).digest("hex");
const SETUP = `${STEPS}
INSERT INTO ${SCHEMA}.setup_done (id, stamp) VALUES (1, '${STAMP}') ON CONFLICT (id) DO UPDATE SET stamp = EXCLUDED.stamp, at = now();
`;
async function isSetUp(pool) {
  try {
    return (await pool.query(`SELECT stamp FROM ${SCHEMA}.setup_done WHERE id = 1`)).rows[0]?.stamp === STAMP;
  } catch (err) {
    if (["42P01", "3F000"].includes(err.code)) return false; // no such table, or no such schema: a new database
    throw err;
  }
}

const runner = (client) => async (sql, params) => (await client.query(qualify(sql), params)).rows;

/* Wraps a node-postgres pool as { query, tx, close }. The caller supplies the driver. */
export async function openPostgres(pg, { url, ca, max = 3 }) {
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const pool = new pg.Pool({ connectionString: url, max, ...(local ? {} : { ssl: ca ? { ca } : { rejectUnauthorized: true } }) });
  if (!(await isSetUp(pool))) await pool.query(SETUP);
  return {
    query: runner(pool),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(runner(client));
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/* Wraps PGlite, a PostgreSQL that runs inside this process, for local use and tests. */
export async function openEmbedded(lite) {
  await lite.exec(SETUP);
  return { query: runner(lite), tx: (fn) => lite.transaction((t) => fn(runner(t))), close: () => lite.close() };
}
