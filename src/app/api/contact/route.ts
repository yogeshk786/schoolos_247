import { NextResponse } from 'next/server';
import { saveContactMessage, saveNewsletterEmail } from '@/lib/db';

// The public Contact and newsletter forms. What they save is read on /admin/demo-bookings.

const LIMITS = { name: 120, school: 160, email: 200, phone: 40, message: 4000 };
const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;

// A few sends per visitor. Kept in memory only: it slows a script down, it is not a lock.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_SENDS = 8;
const sends = new Map<string, number[]>();

function tooMany(visitor: string): boolean {
  const now = Date.now();
  if (sends.size > 5000) sends.clear();
  const recent = (sends.get(visitor) || []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_SENDS) return true;
  sends.set(visitor, [...recent, now]);
  return false;
}

const text = (value: unknown) => (typeof value === 'string' ? value.replaceAll('\u0000', '').trim() : '');

export async function POST(request: Request) {
  // Pressed before the page finished loading: the browser sends the plain form and shows our answer as a page.
  const plain = !(request.headers.get('content-type') || '').includes('application/json');
  const answer = (error: string, status: number) =>
    plain
      ? new Response(error ? `${error} Go back to try again.` : 'We have it. Thank you. Go back to return to School247.', {
          status,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
      : NextResponse.json(error ? { error } : { success: true }, { status });
  const refuse = (error: string, status = 400) => answer(error, status);

  let body: Record<string, unknown>;
  try {
    body = plain ? Object.fromEntries(await request.formData()) : await request.json();
  } catch {
    return refuse('We could not read this form. Please try again.');
  }
  if (!body || typeof body !== 'object') return refuse('We could not read this form. Please try again.');

  // A field people cannot see. Say no rather than pretend it was saved.
  if (text(body.leaveBlank)) return refuse('We could not send this. Please email contact@school247.in instead.');

  const email = text(body.email);
  if (!EMAIL.test(email) || email.length > LIMITS.email) return refuse('Please check the email address.');

  const isNewsletter = body.kind === 'newsletter';
  const name = text(body.name);
  const school = text(body.school);
  const phone = text(body.phone);
  const message = text(body.message);
  if (!isNewsletter) {
    if (!name || !school || !message) return refuse('Please fill in your name, your school and your message.');
    if (message.length > LIMITS.message) return refuse(`Please keep the message under ${LIMITS.message} letters.`);
    if (name.length > LIMITS.name || school.length > LIMITS.school || phone.length > LIMITS.phone) {
      return refuse('Please shorten your name, school or phone number.');
    }
  }

  const visitor = (request.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim();
  if (tooMany(visitor)) return refuse('That is a lot of messages. Please wait ten minutes and try again.', 429);

  try {
    if (isNewsletter) await saveNewsletterEmail(email);
    else await saveContactMessage({ name, school, email, phone, message });
    return answer('', 201);
  } catch (error) {
    console.error('Error saving a website message:', error);
    return refuse('We could not save this just now. Please try again in a minute.', 500);
  }
}
