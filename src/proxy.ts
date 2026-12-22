import { refuseNonAdmin } from '@/lib/adminAuth';

// Asks for the admin password before showing any admin page.
// The API routes check it again themselves.
export function proxy(request: Request) {
  return refuseNonAdmin(request) ?? undefined;
}

export const config = {
  matcher: ['/admin/:path*'],
};
