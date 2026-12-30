import type { Metadata } from 'next';
import Link from 'next/link';
import type { StaticImageData } from 'next/image';
import { DESK } from '@/components/site/pictures';
import Shot from '@/components/site/Shot';
import parentHome from '@/pictures/parent-home.webp';
import teacherAttendance from '@/pictures/teacher-attendance.webp';
import { Check } from 'lucide-react';
import styles from './features.module.css';
import NightSchool from '@/components/site/NightSchool';

export const metadata: Metadata = {
  title: 'All Features & Modules — School247',
  description:
    'Comprehensive product features of School247: School Administration, Admissions, Attendance, Parent App, Fees & Finance, Academics, Communication, and AI Operations.',
};

const MODULE_LIST = [
  {
    id: 'school-administration',
    title: 'School Administration & Student Directory',
    tagline: 'The centralized backbone for institutional control and records',
    desc: 'Consolidate student dossiers, staff credentials, section rosters, and regulatory compliance into a unified system with granular role-based permissions.',
    items: [
      'Comprehensive 360° student record with medical, guardian & academic history',
      'Teacher & staff directory with qualification tracking and role assignments',
      'Class & section capacity management with auto-roll forward across terms',
      'CBSE, ICSE, and State Board format report exports and certificate generation',
      'Granular role-based security: Trustee, Principal, Clerk, Teacher, Parent',
      'Audit log tracking every record change for administrative accountability',
    ],
  },
  {
    id: 'admissions-management',
    title: 'Admissions & Lead Management Pipeline',
    tagline: 'Track walk-ins, website leads, and inquiries from interest to enrollment',
    desc: 'Eliminate lost parent inquiries. Empower your front desk with automated follow-up reminders, interview schedules, and real-time seat occupancy funnels.',
    items: [
      'Omnichannel lead capture: website forms, front desk walk-ins, phone calls',
      'Visual stage pipeline: Inquiry → Document Verification → Assessment → Fee Paid',
      'Automated parent WhatsApp/SMS reminders for entrance interactions',
      'Real-time seat conversion funnel analysis by class and stream',
      'Student admission numbering with custom prefix formats',
      'Document repository for birth certificates, transfer certificates & ID proofs',
    ],
  },
  {
    id: 'attendance-leave',
    title: 'Daily Attendance & Digital Leave',
    tagline: '60-second roll calls with instant guardian absence notifications',
    desc: 'Equip teachers to mark class roll call in seconds. Immediately trigger automated SMS/WhatsApp alerts for unexcused absences and manage digital leave requests without paper slips.',
    items: [
      '1-tap roll call interface designed for smartphones and classroom tablets',
      'Automatic instant SMS/WhatsApp alerts sent to parents of absent students',
      'Parent digital leave application with medical attachment uploads',
      'Class teacher 1-click approval or rejection with custom remarks',
      'Monthly attendance percentage calculations and shortage warning letters',
      'Staff biometric and geo-fenced mobile attendance tracking',
    ],
  },
  {
    id: 'parent-mobile-app',
    title: 'Parent Mobile Application',
    tagline: 'A modern, verified smartphone portal for your school community',
    desc: 'Build lasting parent trust. Put homework, fee receipts, exam timetables, attendance history, and teacher query windows directly in parents’ hands on Android and web portal.',
    items: [
      'Secure parent-student pairing via phone number verification',
      'Daily homework board with teacher instructions and reference attachments',
      'Real-time attendance calendar with green/red status indicators',
      'Fee payment status, installment schedules, and downloadable tax receipts',
      'Official school circulars and announcements with read confirmations',
      'Governed teacher messaging during designated working hours',
    ],
  },
  {
    id: 'fees-finance',
    title: 'Fees & Finance Management',
    tagline: 'Flexible installments, instant UPI collections, and automated recovery',
    desc: 'Simplify institutional cash flow. Configure complex fee categories, send polite automated reminders, and allow parents to pay via UPI or Net Banking with zero manual ledger reconciliation.',
    items: [
      'Custom fee structures: tuition, transport by route, lab, extracurriculars',
      'Sibling discounts, scholarship concessions, and staff fee waivers',
      'Direct online fee payments via UPI (PhonePe, GPay, Paytm) and Cards',
      'Automated SMS/WhatsApp reminders before and on due dates to reduce defaulters',
      'Instant digital receipts generated with unique receipt numbers and QR codes',
      'Daily collection reconciliation and outstanding dues ledger for accountants',
    ],
  },
  {
    id: 'academics-classroom',
    title: 'Academics & Examination Engine',
    tagline: 'Homework, exam date sheets, mark entry, and printed report cards',
    desc: 'Run the exam cycle in one place. Set homework, schedule every paper, let subject teachers enter marks, and print report cards for a whole class in seconds.',
    items: [
      'Daily homework for each class with due dates, shown in the parent app',
      'Exam date sheet with a date and time for every paper, and printable hall tickets',
      'Mark entry grid for subject teachers with automatic totals, percentages and grades',
      'Reminders for pending marks, by subject and teacher',
      'Year-end result with weighted unit tests, half-yearly and annual exams, and pass marks',
      'Printable report cards for the whole class, shown to parents once the principal approves',
    ],
  },
  {
    id: 'communication-hub',
    title: 'School Communication Hub',
    tagline: 'Replace unmonitored WhatsApp chaos with verified institutional broadcasts',
    desc: 'Protect teacher privacy while keeping parents informed. Send rich multimedia circulars with delivery receipts, emergency broadcast alerts, and structured class updates.',
    items: [
      'Official school-wide broadcast channel with guaranteed delivery',
      'Class and section specific announcements with document attachments',
      'Emergency broadcast alerts for weather closures or transport delays',
      'Parent read acknowledgment tracking so management knows who received notices',
      'Zero teacher phone number exposure—all communications occur in-platform',
      'Multi-language notice support for diverse parent communities',
    ],
  },
  {
    id: 'ai-operations',
    title: 'AI-Powered School Operations',
    tagline: 'Assisted automation with strict human-in-the-loop oversight',
    desc: 'The next generation of educational administration. AI answers routine parent admission questions, drafts official circulars, and empowers principals to query school data in natural language.',
    items: [
      '24/7 AI Parent FAQ Concierge for admission criteria, fee dates, and school policies',
      'Natural-language management queries (e.g., "List students with <75% attendance")',
      'AI draft generator for parent notices, holiday greetings, and event circulars',
      'Attendance and fee anomaly detection alerting leadership to unusual patterns',
      'Strict human-in-the-loop controls: AI cannot publish notices without administrative signoff',
      'Privacy boundary: no student confidential health or disciplinary data shared with LLMs',
    ],
  },
];

const SCREENS: Record<string, { big: StaticImageData; small?: StaticImageData }> = {
  'school-administration': DESK.today,
  'attendance-leave': { big: teacherAttendance },
  'parent-mobile-app': { big: parentHome },
  'fees-finance': DESK.fees,
  'academics-classroom': DESK.seating,
};

export default function FeaturesPage() {
  return (
    <div className={styles.page}>
      <section className="page-head">
        <div className={styles.container}>
          <h1>Everything in School247</h1>
          <p>Eight areas, one login. Start with the ones your school needs and add the rest later.</p>
        </div>
      </section>

      <nav className={styles.jump} aria-label="Areas">
        <div>
          {MODULE_LIST.map((m) => <a key={m.id} href={`#${m.id}`}>{m.title.split('&')[0].trim()}</a>)}
        </div>
      </nav>

      <div className={styles.container}>
        {MODULE_LIST.map((mod) => {
          const screen = SCREENS[mod.id];
          return (
            <section key={mod.id} id={mod.id} className={styles.area}>
              <div>
                <h2>{mod.title}</h2>
                <p>{mod.desc}</p>
                <Link href={`/book-demo?module=${mod.id}`}>See it in a demo</Link>
              </div>
              <div>
                {screen && (
                  <div className={`${styles.screen} ${screen.small ? '' : styles.phone}`}>
                    <Shot {...screen} alt={`${mod.title}: the real screen, with a made-up school`} sizes="(min-width: 960px) 850px, 50vw" />
                  </div>
                )}
                <ul>
                  {mod.items.map((item) => <li key={item}><Check size={20} aria-hidden />{item}</li>)}
                </ul>
              </div>
            </section>
          );
        })}
      </div>

      <NightSchool title="See any of these in a live demo" text="Tell us which parts matter to your school and we start there." />
    </div>
  );
}
