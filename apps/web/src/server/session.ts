/**
 * Web session cookie (FR-1.2, T-AUTH-4). The API JWT lives only in this cookie, set by the BFF
 * login route and read only by server code; no JS on the page can see it.
 *
 * `__Host-` prefix: the browser then requires Secure, Path=/ and no Domain, so the cookie cannot
 * be set from a sibling subdomain or overwritten over plain HTTP (D10 L-2). Chromium and Firefox
 * accept Secure cookies on http://localhost, which is how the compose stack and Playwright run.
 */
export const SESSION_COOKIE = '__Host-ifx_session';

/** Upper bound of the API token lifetime (12 h, FR-1.3); the cookie never outlives it. */
export const MAX_SESSION_SECONDS = 12 * 60 * 60;
const MIN_SESSION_SECONDS = 60;
const MAX_TOKEN_CHARS = 4096;

export interface CookieSpec {
  name: string;
  value: string;
  httpOnly: true;
  secure: true;
  sameSite: 'lax';
  path: '/';
  maxAge: number;
}

/** Max-Age from the API's `expires_at`, clamped to (60 s .. 12 h). */
export function sessionMaxAge(expiresAt: string | undefined, nowMs: number = Date.now()): number {
  const t = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  if (Number.isNaN(t)) return MAX_SESSION_SECONDS;
  return Math.max(
    MIN_SESSION_SECONDS,
    Math.min(MAX_SESSION_SECONDS, Math.floor((t - nowMs) / 1000)),
  );
}

export function sessionCookie(token: string, maxAge: number): CookieSpec {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge,
  };
}

/** Expires the cookie now (logout, or the API said the token is no longer valid). */
export function clearedCookie(): CookieSpec {
  return sessionCookie('', 0);
}

export function serializeCookie(c: CookieSpec): string {
  const parts = [
    `${c.name}=${c.value}`,
    `Path=${c.path}`,
    `Max-Age=${c.maxAge}`,
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
  ];
  return parts.join('; ');
}

/** JWT-shaped (three base64url segments) and bounded, so junk never reaches a body read or the API. */
export function isPlausibleToken(value: string): boolean {
  return (
    value.length <= MAX_TOKEN_CHARS &&
    /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)
  );
}

/** The session token from a request's Cookie header, or null (also null if it is not plausible). */
export function readSessionToken(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === SESSION_COOKIE) {
      const v = part.slice(i + 1).trim();
      return isPlausibleToken(v) ? v : null;
    }
  }
  return null;
}
