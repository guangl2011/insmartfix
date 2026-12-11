/**
 * Everything the web app keeps on the device for one user, and how it is removed (FR-8.1, D11,
 * release-blocking for G2). Sign-out and a different user signing in end here (session expiry alone keeps the data).
 *
 * What is wiped for `userId`:
 *  - completion drafts `draft:<uid>:*`, plus the pending in-memory autosaves of the shared draft
 *    store (`wipeDraftsForUser`), so a late flush cannot write one back;
 *  - cached work-order packets `ifx:wo:<uid>:*` (`detailCachePrefix`), which hold asset and site data;
 *  - the offline queue `queue:<uid>` (core `queueKey`), which holds completion notes.
 * Not wiped: `ifx:codes:*` (the failure-code catalog is the same for every user and holds no
 * personal data).
 *
 * POLICY (FR-8.1, FR-7.2; decided at review of M4-T11): the wipe happens on an explicit sign-out
 * (after the unsent-report confirm) and when a DIFFERENT user signs in on this browser
 * (`SessionMarker`). A session that EXPIRES (a 401 from any call, including the failure-codes load)
 * only goes to /login: the same user's drafts, queued reports and photos are KEPT, so signing in
 * again resumes sending and a 401 in the field never loses work. Everything is keyed by user, so
 * another user cannot load it, and it is wiped the moment they sign in. Trade-off for the owner to
 * accept: after an expiry, the previous user's data stays on the device until the next sign-out or
 * sign-in by someone else.
 */
import { draftKey, queueKey, type StoragePort } from '@insmartfix/core';
import { createLocalStorage } from '../adapters';
import { wipeDraftsForUser } from '../completion/draftStore';
import { wipeLiveQueue } from '../completion/liveQueue';
import { detailCachePrefix } from '../jobs/cache';

/** Whose session this browser last held (a user id, not a secret): a different user signing in wipes it. */
export const SESSION_KEY = 'ifx:session';
/** A sign-out whose wipe failed: retried when /login opens. */
export const WIPE_PENDING_KEY = 'ifx:wipe-pending';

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
    // Belt and braces for drafts the shared store did not know about (another tab, an older build).
    () => deleteKeys(storage, draftKey(userId, '')),
    () => deleteKeys(storage, detailCachePrefix(userId)),
    // In ORDER: first every queue instance of this user (live, or retired and still finishing a
    // request) is stopped and waited for, and the stored photos go; only then are the persisted
    // queue keys deleted. Run side by side, a late response could write the queue back after it.
    // The key delete takes the exact queue key plus `:`-suffixed copies; a bare prefix would also
    // match another user's key (`queue:u1` vs `queue:u10`).
    async () => {
      let first: unknown;
      try {
        await wipeLiveQueue(userId);
      } catch (e) {
        first = e;
      }
      await deleteKeys(storage, `${queueKey(userId)}:`, queueKey(userId));
      if (first) throw first;
    },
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

/** The users whose sign-out wipe failed, in order. A second failure never overwrites the first. */
export async function readPendingWipes(
  storage: StoragePort = createLocalStorage(),
): Promise<string[]> {
  const raw = await storage.get(WIPE_PENDING_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string');
    // An older build stored the bare id, which can itself parse as JSON (digits, true, null).
    return [typeof parsed === 'string' ? parsed : raw];
  } catch {
    return [raw]; // an older build stored the bare user id
  }
}
async function writePendingWipes(storage: StoragePort, ids: string[]) {
  if (ids.length === 0) await storage.delete(WIPE_PENDING_KEY);
  else await storage.set(WIPE_PENDING_KEY, JSON.stringify(ids));
}
export async function markPendingWipe(userId: string, storage: StoragePort = createLocalStorage()) {
  const ids = await readPendingWipes(storage);
  if (!ids.includes(userId)) await writePendingWipes(storage, [...ids, userId]);
}
/** Removes one user from the list (their wipe finished, or they signed in again). */
export async function clearPendingWipe(
  userId: string,
  storage: StoragePort = createLocalStorage(),
) {
  const ids = await readPendingWipes(storage);
  if (ids.includes(userId))
    await writePendingWipes(
      storage,
      ids.filter((i) => i !== userId),
    );
}
