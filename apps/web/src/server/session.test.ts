// @vitest-environment node
import {
  clearedCookie,
  MAX_SESSION_SECONDS,
  readSessionToken,
  serializeCookie,
  sessionCookie,
  sessionMaxAge,
  SESSION_COOKIE,
} from './session';

describe('session cookie (T-AUTH-4)', () => {
  it('uses the __Host- prefix with HttpOnly, Secure, SameSite=Lax, Path=/ and a Max-Age, no Domain', () => {
    const header = serializeCookie(sessionCookie('jwt', 3600));
    expect(SESSION_COOKIE).toBe('__Host-ifx_session');
    expect(header).toBe(
      '__Host-ifx_session=jwt; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Lax',
    );
    expect(header).not.toMatch(/domain/i);
  });

  it('clears with Max-Age=0 and an empty value', () => {
    expect(serializeCookie(clearedCookie())).toMatch(
      /^__Host-ifx_session=; .*Max-Age=0; HttpOnly; Secure/,
    );
  });

  it('derives Max-Age from expires_at, clamped to 60 s .. 12 h', () => {
    const now = Date.parse('2026-12-10T00:00:00Z');
    expect(sessionMaxAge('2026-12-10T01:00:00Z', now)).toBe(3600);
    expect(sessionMaxAge('2027-01-01T00:00:00Z', now)).toBe(MAX_SESSION_SECONDS);
    expect(sessionMaxAge('2026-12-09T00:00:00Z', now)).toBe(60);
    expect(sessionMaxAge(undefined, now)).toBe(MAX_SESSION_SECONDS);
    expect(sessionMaxAge('not a date', now)).toBe(MAX_SESSION_SECONDS);
  });

  it('reads only its own cookie', () => {
    expect(readSessionToken('a=1; __Host-ifx_session=tok; b=2')).toBe('tok');
    expect(readSessionToken('ifx_session=other')).toBeNull();
    expect(readSessionToken('__Host-ifx_session=')).toBeNull();
    expect(readSessionToken(null)).toBeNull();
    expect(readSessionToken('garbage')).toBeNull();
  });
});
