'use client';
import { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import styles from './home.module.css';

/* The kinds of question the app's Ask box answers today. All names and figures here are made up. */
const ASKED = [
  { q: 'Who has not paid in class 5?', say: '3 students in class 5 owe ₹18,000. All of it is late.', rows: [['Aarav Sharma, 5-A', '₹6,000'], ['Aditya Rao, 5-A', '₹6,000'], ['Ananya Iyer, 5-A', '₹6,000']], act: 'Prepare 3 reminders' },
  { q: 'Who is below 75% attendance?', say: '2 students are below 75% this month.', rows: [['Rohan Mehta, 6-A', '68%'], ['Myra Gupta, 5-A', '72%']] },
  { q: 'How much money came in this week?', say: '₹84,000 came in this week.', rows: [['UPI', '₹52,000'], ['Cash', '₹20,000'], ['Cheque', '₹12,000']] },
  { q: 'Write a notice in Hindi: school is closed on Friday', say: 'Here is the notice. It goes to all parents when you say yes.', note: 'प्रिय अभिभावक, शुक्रवार, 8 जनवरी 2027 को विद्यालय बंद रहेगा। अगली कक्षाएँ सोमवार से लगेंगी।', act: 'Yes, send it' },
];

export default function AskDemo() {
  const [at, setAt] = useState(0);
  const [thinking, setThinking] = useState(false);
  const [pressed, setPressed] = useState(false);
  const a = ASKED[at];

  useEffect(() => {
    if (!thinking) return;
    const t = setTimeout(() => setThinking(false), 650);
    return () => clearTimeout(t);
  }, [thinking]);

  const ask = (i: number) => { setAt(i); setPressed(false); setThinking(true); };

  return (
    <div className={styles.ask}>
      <div className={styles.askBox}>
        <p>{a.q}</p>
        <span aria-hidden><ArrowUp size={20} /></span>
      </div>
      <div className={styles.answer} aria-live="polite">
        {thinking ? (
          <p className={styles.dots} role="status" aria-label="Looking it up"><i /><i /><i /></p>
        ) : (
          <>
            <p>{a.say}</p>
            {a.rows && <dl>{a.rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
            {a.note && <blockquote lang="hi">{a.note}</blockquote>}
            {a.act && (pressed
              ? <p className={styles.quiet}>In your own school this would now be done. Here it is only a demo.</p>
              : <button type="button" className={styles.act} onClick={() => setPressed(true)}>{a.act}</button>)}
          </>
        )}
      </div>
      <div className={styles.questions}>
        {ASKED.map((x, i) => i !== at && <button key={x.q} type="button" onClick={() => ask(i)}>{x.q}</button>)}
      </div>
    </div>
  );
}
