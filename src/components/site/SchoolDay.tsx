'use client';
import { useState } from 'react';
import { Check } from 'lucide-react';
import School from './School';
import styles from './day.module.css';

/* Four real moments of the app's day. The message wording is the app's own; the school and people are made up. */
const MOMENTS = [
  { key: 'dawn', time: '8:40 am', hour: 8, minute: 40, title: 'A child is absent', text: 'The teacher saves attendance. The message to the parent is already written.' },
  { key: 'noon', time: '12:15 pm', hour: 12, minute: 15, title: 'A parent pays', text: 'Type what happened. Press yes. The receipt is in the parent’s app.' },
  { key: 'dusk', time: '4:20 pm', hour: 4, minute: 20, title: 'Marks come in', text: 'Teachers type marks once. Totals, grades and report cards follow.' },
  { key: 'night', time: '9:30 pm', hour: 9, minute: 30, title: 'A parent has a question', text: 'The office is closed. The answer still comes, in Hindi or English.' },
];

const Absent = () => (
  <>
    <div className={styles.card}>
      <p className={styles.cardTitle}>Class 5-A attendance</p>
      {[['Aarav Sharma', 'P'], ['Diya Patel', 'A'], ['Kabir Khan', 'P'], ['Ishita Verma', 'P']].map(([n, m]) => (
        <p key={n} className={styles.row}><span>{n}</span><b className={m === 'A' ? styles.absent : styles.present}>{m === 'A' ? 'Absent' : 'Present'}</b></p>
      ))}
      <p className={styles.done}><Check size={18} aria-hidden /> Saved. 11 present, 1 absent.</p>
    </div>
    <div className={`${styles.card} ${styles.second}`}>
      <p className={styles.from}>Message to Diya’s parent</p>
      <p>Dear Rakesh Patel, Diya Patel was marked absent on 4 January 2027. Please let us know the reason.</p>
      <p className={styles.from}>Green Valley Public School</p>
    </div>
  </>
);
const Paid = () => (
  <>
    <div className={styles.card}>
      <p className={styles.said}>Kabir Khan 5-A paid 6,000 by UPI</p>
      <p>Record ₹6,000 from Kabir Khan, class 5-A, paid by UPI?</p>
      <p className={styles.buttons}><span>Yes, record it</span><span>No</span></p>
    </div>
    <div className={`${styles.card} ${styles.second}`}>
      <p className={styles.from}>Receipt 1003</p>
      <p className={styles.big}>₹6,000</p>
      <p className={styles.row}><span>Term 3 tuition</span><b className={styles.present}>Paid</b></p>
      <p className={styles.row}><span>Still to pay</span><b>₹0</b></p>
    </div>
  </>
);
const Marks = () => (
  <>
    <div className={styles.card}>
      <p className={styles.cardTitle}>Unit test 1, Maths, out of 25</p>
      {[['Aarav Sharma', 21], ['Ananya Iyer', 18], ['Kabir Khan', 21], ['Ishita Verma', 23]].map(([n, m]) => (
        <p key={n} className={styles.row}><span>{n}</span><b className={styles.mark}>{m}</b></p>
      ))}
    </div>
    <div className={`${styles.card} ${styles.second}`}>
      <p className={styles.from}>Kabir Khan, all subjects</p>
      <p className={styles.big}>77.6%</p>
      {[['English', 17], ['Hindi', 19], ['Maths', 21], ['Science', 24], ['Social Science', 16]].map(([s, m]) => (
        <p key={s} className={styles.barRow}><span>{s}</span><i><i style={{ width: `${Number(m) * 4}%` }} /></i><b>{m}</b></p>
      ))}
    </div>
  </>
);
const Question = () => (
  <div className={`${styles.card} ${styles.chat}`}>
    <p className={styles.cardTitle}>Ask about exams and events</p>
    <p className={styles.said} lang="hi">गणित की परीक्षा कब है?</p>
    <p className={styles.reply} lang="hi">गणित की परीक्षा सोमवार, 18 जनवरी 2027 को सुबह 9 बजे से दोपहर 12 बजे तक है।</p>
    <p className={styles.said}>Is Thursday a holiday?</p>
    <p className={styles.reply}>Yes. Thursday, 14 January is Makar Sankranti. School is closed.</p>
  </div>
);
const SCENES = [Absent, Paid, Marks, Question];

export default function SchoolDay() {
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(true);
  const now = MOMENTS[at];

  return (
    <div className={styles.day}>
      <div className={styles.stage} data-time={now.key}>
        {MOMENTS.map((m) => <div key={m.key} className={`${styles.sky} ${styles[m.key]} ${m.key === now.key ? styles.shown : ''}`} />)}
        <div className={styles.stars} aria-hidden />
        <div className={styles.orbit} aria-hidden><i /></div>
        <School hour={now.hour} minute={now.minute} className={styles.school} />
        {SCENES.map((Scene, i) => (
          <div key={MOMENTS[i].key} className={`${styles.scene} ${i === at ? styles.shown : ''}`} aria-hidden={i !== at}><Scene /></div>
        ))}
      </div>

      <div className={styles.moments}>
        {MOMENTS.map((m, i) => (
          <button key={m.key} type="button" aria-pressed={i === at} className={styles.moment} onClick={() => { setAt(i); setPlaying(false); }}>
            <span className={styles.line}>
              {i === at && playing && <i onAnimationEnd={() => setAt((at + 1) % MOMENTS.length)} />}
            </span>
            <time>{m.time}</time>
            <b>{m.title}</b>
            <span className={styles.about}>{m.text}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
