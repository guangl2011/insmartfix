/**
 * Everything the web app keeps on the device for one user, and how it is removed (FR-8.1, D11,
 * release-blocking for G2). Sign-out and session expiry both end here.
 *
 * What is wiped for `userId`:
 *  - completion drafts `draft:<uid>:*`, plus the pending in-memory autosaves of the shared draft
 *    store (`wipeDraftsForUser`), so a late flush cannot write one back;
 *  - cached work-order packets `ifx:wo:<uid>:*` (`detailCachePrefix`), which hold asset and site data;
 *  - the offline queue `queue:<uid>` (core `queueKey`), which holds completion notes.
 * Not wiped: `ifx:codes:*` (the failure-code catalog is the same for every user and holds no
 * personal data).
 *
 * POLICY (decision recorded for M4-T9's review item): a 401 from the failure-codes load, like a 401
 * from any other call, means the session is gone. The BFF has already cleared the cookie, the
 * screen goes to /login, and the data of the user whose session ended is WIPED when /login loads
 * (`SessionSweep`), unless the session turns out to be alive. Rationale: this is a shared field
 * device, an expired session must not leave one contractor's notes and site data readable to the
 * next person who signs in, and a draft that cannot be sent without a session is not recoverable by
 * the next user anyway. The cost is that unsent notes are lost on expiry; sign-out warns about
 * that, and expiry cannot ask.
 */
import { draftKey, queueKey, type StoragePort } from '@insmartfix/core';
import { createLocalStorage } from '../adapters';
import { wipeDraftsForUser } from '../completion/draftStore';
import { wipeLiveQueue } from '../completion/liveQueue';
import { detailCachePrefix } from '../jobs/cache';

/** Whose session this browser last held (a user id, not a secret): lets /login clean up after expiry. */
export const SESSION_KEY = 'ifx:session';

/** Deletes every key with `prefix` (plus `exact`); one failing delete never skips the rest. */
async function deleteKeys(storage: StoragePort, prefix: string, exact?: string): Promise<void> {
  const keys = new Set<string>(exact ? [exact] : []);
  for (const k of await storage.keys(prefix)) keys.add(k);
  const results = await Promise.allSettled([...keys].map((k) => storage.delete(k)));
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
}

/**
 * Wipes this user's on-device data. Each step is independent: one failing never skips the others.
 * Rejects afterwards if any step failed, so the caller can report it.
 */
export async function wipeUserData(
  userId: string,
  storage: StoragePort = createLocalStorage(),
): Promise<void> {
  const steps = [
    () => wipeDraftsForUser(userId),
    // The live queue instance (in-flight send, in-memory state) and the stored photos.
    () => wipeLiveQueue(userId),
    // Belt and braces for drafts the shared store did not know about (another tab, an older build).
    () => deleteKeys(storage, draftKey(userId, '')),
    () => deleteKeys(storage, detailCachePrefix(userId)),
    // The exact queue key plus `:`-suffixed copies. A bare prefix would also match another user's
    // key (`queue:u1` vs `queue:u10`).
    () => deleteKeys(storage, `${queueKey(userId)}:`, queueKey(userId)),
  ];
  const results = await Promise.allSettled(steps.map((step) => step()));
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
}

export function readSessionMarker(storage: StoragePort = createLocalStorage()) {
  return storage.get(SESSION_KEY);
}
export function writeSessionMarker(userId: string, storage: StoragePort = createLocalStorage()) {
  return storage.set(SESSION_KEY, userId);
}
export function clearSessionMarker(storage: StoragePort = createLocalStorage()) {
  return storage.delete(SESSION_KEY);
}
