'use client';
import { useState } from 'react';
import Image from 'next/image';
import styles from './home.module.css';

const ROOMS = [
  { key: 'today', title: 'Today', text: 'A short list each morning: attendance not marked, leave to answer, a parent waiting. Each has its button.', w: 1600, h: 1025 },
  { key: 'fees', title: 'Fees', text: 'Who owes, since when, and how much. Record a payment or send reminders from the same list.', w: 1600, h: 1092 },
  { key: 'seating', title: 'Exam seating', text: 'Seats that keep classmates apart. Room lists and hall tickets print from it.', w: 1500, h: 977 },
  { key: 'results', title: 'Results', text: 'Averages, spread of marks and toppers for each exam, and report cards for the whole class.', w: 1050, h: 1323 },
  { key: 'salaries', title: 'Salaries', text: 'The month’s pay sheet, worked out from staff attendance. Slips print in one press.', w: 1500, h: 616 },
];

export default function Rooms() {
  const [at, setAt] = useState('today');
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
          <Image key={r.key} src={`/images/product/${r.key}.webp`} alt={`The ${r.title} page in School247`} width={r.w} height={r.h} sizes="(min-width: 960px) 820px, 100vw" className={r.key === at ? styles.on : ''} aria-hidden={r.key !== at} />
        ))}
      </div>
    </div>
  );
}
