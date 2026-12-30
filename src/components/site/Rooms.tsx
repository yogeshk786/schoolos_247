'use client';
import { useState } from 'react';
import { DESK } from './pictures';
import Shot from './Shot';
import styles from './home.module.css';

const ROOMS = [
  { key: 'today', title: 'Today', text: 'A short list each morning: attendance not marked, leave to answer, a parent waiting. Each has its button.' },
  { key: 'fees', title: 'Fees', text: 'Who owes, since when, and how much. Record a payment or send reminders from the same list.' },
  { key: 'seating', title: 'Exam seating', text: 'Seats that keep classmates apart. Room lists and hall tickets print from it.' },
  { key: 'results', title: 'Results', text: 'Averages, spread of marks and toppers for each exam, and report cards for the whole class.' },
  { key: 'salaries', title: 'Salaries', text: 'The month’s pay sheet, worked out from staff attendance. Slips print in one press.' },
] as const;

export default function Rooms() {
  const [at, setAt] = useState<string>('today');
  return (
    <div className={styles.rooms}>
      <div className={styles.roomList}>
        {ROOMS.map((r) => (
          <button key={r.key} type="button" aria-pressed={r.key === at} onClick={() => setAt(r.key)}>
            <b>{r.title}</b>
            <span>{r.text}</span>
          </button>
        ))}
      </div>
      <div className={styles.roomPicture} data-room={at}>
        {ROOMS.map((r) => (
          <Shot key={r.key} {...DESK[r.key]} alt={`The ${r.title} page in School247`} sizes="(min-width: 960px) 1040px, 50vw" className={r.key === at ? styles.on : ''} aria-hidden={r.key !== at} />
        ))}
      </div>
    </div>
  );
}
