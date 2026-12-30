'use client';
import { useRef, useState, type FormEvent } from 'react';
import { sendForm } from '@/components/sendForm';
import styles from '@/app/resources/resources.module.css';

export default function NewsletterForm() {
  const [subscribed, setSubscribed] = useState(false);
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
    const problem = await sendForm(data);
    busy.current = false;
    setSending(false);
    if (problem) setError(problem);
    else setSubscribed(true);
  };

  if (subscribed) {
    return (
      <p role="status" style={{ fontWeight: 600, fontSize: '1.0625rem' }}>
        You are on the list. Thank you.
      </p>
    );
  }

  return (
    <form className={styles.newsForm} method="post" action="/api/contact" onSubmit={submit}>
      <input type="hidden" name="kind" value="newsletter" />
      <input type="email" name="email" required maxLength={200} autoComplete="email" aria-label="Your email address" placeholder="Your email address" />
      <input type="text" name="leaveBlank" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hp" />
      <button type="submit" className="btn btn-primary" disabled={sending}>
        {sending ? 'Saving…' : 'Subscribe'}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
