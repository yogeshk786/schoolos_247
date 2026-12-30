'use client';
import { useRef, useState, type FormEvent } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { sendForm } from '@/components/sendForm';
import styles from '@/app/contact/contact.module.css';

export default function ContactForm() {
  const [sentTo, setSentTo] = useState('');
  const [sending, setSending] = useState(false);
  const busy = useRef(false); // a second press can come before the button is redrawn
  const [error, setError] = useState('');

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy.current) return;
    busy.current = true;
    const data = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setSending(true);
    setError('');
    const problem = await sendForm({ kind: 'message', ...data });
    busy.current = false;
    setSending(false);
    if (problem) setError(problem);
    else setSentTo(data.email.trim());
  };

  if (sentTo) {
    return (
      <div className={styles.sent} role="status">
        <CheckCircle2 size={44} color="#0B6B3A" aria-hidden />
        <h3>We have your message</h3>
        <p>
          Thank you. We will reply to <strong>{sentTo}</strong>.
        </p>
        <button type="button" className="btn btn-secondary" onClick={() => setSentTo('')}>
          Send another message
        </button>
      </div>
    );
  }

  return (
    <form className={styles.form} method="post" action="/api/contact" onSubmit={submit}>
      <div className={styles.formGroup}>
        <label htmlFor="name">Your name *</label>
        <input type="text" id="name" name="name" required maxLength={120} autoComplete="name" placeholder="e.g. Meenakshi Sundaram" />
      </div>
      <div className={styles.formGroup}>
        <label htmlFor="school">School or organisation *</label>
        <input type="text" id="school" name="school" required maxLength={160} autoComplete="organization" placeholder="e.g. Model English High School" />
      </div>
      <div className={styles.formGroup}>
        <label htmlFor="email">Email address *</label>
        <input type="email" id="email" name="email" required maxLength={200} autoComplete="email" placeholder="meenakshi@schooledu.in" />
      </div>
      <div className={styles.formGroup}>
        <label htmlFor="phone">Phone or WhatsApp number</label>
        <input type="tel" id="phone" name="phone" maxLength={40} autoComplete="tel" placeholder="+91 98765 00000" />
      </div>
      <div className={styles.formGroup}>
        <label htmlFor="message">How can we help? *</label>
        <textarea id="message" name="message" rows={4} required maxLength={4000} placeholder="Tell us what you need, or ask a question" />
      </div>
      <input type="text" name="leaveBlank" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hp" />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary" disabled={sending}>
        {sending ? 'Sending…' : 'Send message'}
      </button>
    </form>
  );
}
