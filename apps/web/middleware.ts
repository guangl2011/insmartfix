import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/src/server/session';

/**
 * Unauthenticated page requests go to /login (FR-1.2). This only checks that the session cookie
 * exists; the server components verify it against `GET /me` and the API rejects a bad token, so
 * a forged cookie gets a redirect loop at worst and never any data.
 */
const PUBLIC_PATHS = ['/login'];
// `/` is the M0 shell until M4-T2 replaces it with a redirect to /inbox.
const PUBLIC_EXACT = ['/'];

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (
    PUBLIC_EXACT.includes(pathname) ||
    PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  )
    return NextResponse.next();
  if (request.cookies.get(SESSION_COOKIE)?.value) return NextResponse.next();

  const login = request.nextUrl.clone();
  login.pathname = '/login';
  login.search = '';
  return NextResponse.redirect(login);
}

export const config = {
  // API routes answer 401 JSON themselves; static assets and health checks are public.
  matcher: ['/((?!api/|_next/|favicon.ico|.*\\.[a-zA-Z0-9]+$).*)'],
};
