import type { Metadata } from 'next';
import Link from 'next/link';
import Shot from '@/components/site/Shot';
import parentFees from '@/pictures/parent-fees.webp';
import parentHome from '@/pictures/parent-home.webp';
import parentResults from '@/pictures/parent-results.webp';
import teacherAttendance from '@/pictures/teacher-attendance.webp';
import SchoolDay from '@/components/site/SchoolDay';
import AskDemo from '@/components/site/AskDemo';
import Rooms from '@/components/site/Rooms';
import Jobs from '@/components/site/Jobs';
import NightSchool from '@/components/site/NightSchool';
import styles from '@/components/site/home.module.css';

export const metadata: Metadata = {
  title: { absolute: 'School247: the school office that never closes' },
  description:
    'AI software for Indian schools. It writes the absence message, chases the late fee and answers parents’ exam questions. Your staff check it and say yes.',
};

const PHONES = [
  { src: parentHome, alt: 'Parent app: the child’s day', label: 'Parent: home' },
  { src: parentFees, alt: 'Parent app: fees and receipts', label: 'Parent: fees' },
  { src: teacherAttendance, alt: 'Teacher app: marking attendance', label: 'Teacher: attendance' },
  { src: parentResults, alt: 'Parent app: exam results', label: 'Parent: results' },
];

const STEPS = [
  { title: 'Bring your students', text: 'Upload your Excel file, or copy the cells and paste them in. Every student gets an enrolment number.' },
  { title: 'Set your fees and classes', text: 'Say what each class pays and who teaches what. New admissions are charged from it.' },
  { title: 'Invite teachers and parents', text: 'Teachers get a login. Parents get a one-time code for the phone number you have on record.' },
];

const FAQ = [
  { q: 'Do we have to drop our present software?', a: 'No. Start with one job, such as attendance or fees, and keep the rest as it is. Move more over when you are ready.' },
  { q: 'Do parents have to install anything?', a: 'No. The parent app opens in the phone’s browser. They can add it to the home screen, where it opens like any other app.' },
  { q: 'Does it send messages by itself?', a: 'It writes them. Your office sends them from the school’s own WhatsApp with one tap. If you connect a WhatsApp Business, SMS or email account, the jobs you switch on are sent for you.' },
  { q: 'How do parents pay fees?', a: 'The parent app has a UPI button. Your office confirms the payment, and the receipt appears in the parent’s app.' },
  { q: 'What does the AI see?', a: 'Phone numbers are never sent to it. It looks up records to answer your staff, and it cannot change one: it prepares the change, and a person says yes. The assistant parents use knows only exam dates and school events.' },
  { q: 'What does it cost?', a: 'It depends on how many students you have. Tell us in the demo and you get a price for your school.' },
];

export default function HomePage() {
  return (
    <>
      <section className={styles.top}>
        <div className={styles.topWords}>
          <h1>The school office that never closes</h1>
          <div>
            <p>School247 is AI software for Indian schools. It writes the absence message, chases the late fee and answers parents’ exam questions. Your staff check it and say yes.</p>
            <div className={styles.pair}>
              <Link href="/book-demo" className="btn btn-primary btn--lg">Book a demo</Link>
              <Link href="/features" className="btn btn-outline btn--lg">See all features</Link>
            </div>
          </div>
        </div>
        <SchoolDay />
      </section>

      <section className={styles.blue}>
        <div className={styles.split}>
          <div>
            <h2>Ask the way you would ask your clerk</h2>
            <p>Type a question in plain words. It reads your own school’s records and answers. If something has to change, it prepares the change and waits for your yes.</p>
          </div>
          <AskDemo />
        </div>
      </section>

      <section className={styles.band}>
        <div className={styles.head}>
          <h2>One place for the whole school</h2>
          <p>These are the real screens, with a made-up school in them.</p>
        </div>
        <Rooms />
        <p className={styles.also}>
          Also inside: admissions, timetable, syllabus, homework, leave, online tests, certificates, expenses and a school store. <Link href="/features">See all features</Link>
        </p>
      </section>

      <section className={styles.phones}>
        <div className={styles.phonesWords}>
          <h2>One app for parents, one for teachers</h2>
          <p>Parents see attendance, homework, fees and results for their own child. Teachers mark a class from their phone. Both open in any browser, with nothing to download.</p>
        </div>
        <div className={styles.phoneRow}>
          {PHONES.map((p) => (
            <figure key={p.label}>
              <Shot big={p.src} alt={p.alt} />
            </figure>
          ))}
        </div>
      </section>

      <section className={styles.band}>
        <div className={styles.split}>
          <div className={styles.stay}>
            <h2>Switch on the jobs you are tired of</h2>
            <p>Each job has one trigger and one result. Leave a job off and it waits on your list for a yes.</p>
            <dl>
              <div><dt>A person decides</dt><dd>The AI prepares. It never records a payment or sends a notice on its own.</dd></div>
              <div><dt>Teachers see their classes only</dt><dd>No fees and no parents’ phone numbers.</dd></div>
              <div><dt>Everything is written down</dt><dd>The activity log shows who did what, and when.</dd></div>
            </dl>
          </div>
          <Jobs />
        </div>
      </section>

      <section className={`${styles.band} ${styles.start}`}>
        <h2>Start with the Excel file you already have</h2>
        <ol>
          {STEPS.map((s) => <li key={s.title}><h3>{s.title}</h3><p>{s.text}</p></li>)}
        </ol>
      </section>

      <section className={styles.band} id="faq">
        <div className={styles.split}>
          <h2>What schools ask us</h2>
          <div className={styles.faq}>
            {FAQ.map((f, i) => (
              <details key={f.q} name="faq" open={i === 0}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <NightSchool title="See a whole school day in 25 minutes" text="We open School247 with you and go from morning attendance to the evening’s questions." />
    </>
  );
}
