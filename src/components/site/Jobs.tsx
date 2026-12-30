'use client';
import { useState } from 'react';
import styles from './home.module.css';

/* The app's own automations: server/automations.js. */
const JOBS = [
  ['A child is marked absent', 'Writes to the parent'],
  ['A fee is late', 'Writes a reminder, at most once a week'],
  ['A fee is due within 3 days', 'Writes one reminder'],
  ['A class has no attendance by closing time', 'Nudges the class teacher'],
  ['Marks are missing 2 days after an exam', 'Nudges the subject teacher'],
  ['An enquiry has waited 2 days', 'Puts it on today’s call list'],
  ['It is Monday morning', 'Writes the week’s summary for you'],
];

export default function Jobs() {
  const [on, setOn] = useState(() => JOBS.map((_, i) => i < 3));
  return (
    <ul className={styles.jobs}>
      {JOBS.map(([when, does], i) => (
        <li key={when}>
          <button type="button" role="switch" aria-checked={on[i]} onClick={() => setOn(on.map((v, j) => (j === i ? !v : v)))}>
            <span><b>{when}</b>{does}</span>
            <i aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}
