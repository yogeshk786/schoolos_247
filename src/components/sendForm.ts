/** Sends a public form. Returns '' when it is saved, otherwise a sentence to show. */
export async function sendForm(data: Record<string, string>): Promise<string> {
  try {
    const res = await fetch('/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (res.ok) return '';
    const answer = await res.json().catch(() => null);
    return answer?.error || 'We could not send this. Please try again in a minute.';
  } catch {
    return 'We could not send this. Check your internet and try again.';
  }
}
