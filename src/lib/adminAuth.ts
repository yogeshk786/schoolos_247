import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Password check for the booking admin. Returns a Response to send when the caller
 * is not allowed, or null when they are. With no ADMIN_PASSWORD set, nobody gets in.
 */
export function refuseNonAdmin(request: Request): Response | null {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) {
    return new Response('Admin access is not set up. Set ADMIN_PASSWORD.', { status: 503 });
  }

  const [scheme, encoded = ''] = (request.headers.get('authorization') || '').split(' ');
  const expected = `${process.env.ADMIN_USER || 'admin'}:${password}`;
  if (scheme === 'Basic' && timingSafeEqual(digest(Buffer.from(encoded, 'base64').toString()), digest(expected))) {
    return null;
  }

  return new Response('Sign in required.', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="School247 admin", charset="UTF-8"', 'Cache-Control': 'no-store' },
  });
}
