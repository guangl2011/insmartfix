/**
 * Full sign-out (FR-8.1, D11, T-AUTH-13, T-ACCT-1). Order matters:
 *  0. Pause the user's queue (nothing is sent while the session ends); resumed if step 1 fails.
 *  1. `POST /api/auth/logout`: the BFF revokes the token upstream while it still holds it, then
 *     clears the httpOnly cookie. Only that response can drop the cookie, so if it does not arrive
 *     (offline, 5xx) the user is still signed in and NOTHING is wiped: deleting unsent notes
 *     without ending the session would only lose work. The caller shows Retry.
 *  2. Once the cookie is gone, wipe this user's drafts, cached packets and queue (`wipeUserData`).
 *     The wipe never throws; a step that fails is reported as `wiped: false`.
 */
import { REVOKED_HEADER } from './notices';
import type { BrowserApiOptions } from '../data/browser';
import { pauseLiveQueue } from '../completion/liveQueue';
import { clearSessionMarker, markPendingWipe, wipeUserData } from './wipe';

export type SignOutResult = { ok: true; wiped: boolean; revoked: boolean } | { ok: false };

export async function signOut(userId: string, api: BrowserApiOptions = {}): Promise<SignOutResult> {
  const { origin: base, fetchImpl } = api;
  const origin =
    base ?? (typeof window === 'undefined' ? 'http://localhost' : window.location.origin);
  let revoked = true;
  // Nothing is sent while the session is being ended; if the logout fails the user stays signed in
  // and the queue carries on.
  const resume = await pauseLiveQueue(userId).catch(() => () => {});
  try {
    const request = new Request(`${origin}/api/auth/logout`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    });
    const res = await (fetchImpl ?? ((r: Request) => fetch(r)))(request);
    if (!res.ok) {
      resume();
      return { ok: false };
    }
    revoked = res.headers.get(REVOKED_HEADER) !== '0';
  } catch {
    resume();
    return { ok: false };
  }
  // The cookie is gone: this queue is never resumed (the wipe disposes it).
  let wiped = true;
  await wipeUserData(userId).catch(() => {
    wiped = false;
  });
  // A failed wipe is remembered so /login retries it (`PendingWipe`); a clean one clears the marker.
  if (wiped) await clearSessionMarker().catch(() => {});
  else await markPendingWipe(userId).catch(() => {});
  return { ok: true, wiped, revoked };
}
