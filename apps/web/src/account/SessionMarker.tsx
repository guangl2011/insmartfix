'use client';
import { useEffect } from 'react';
import { useMe } from '../shell/IdentityProvider';
import {
  clearPendingWipe,
  markPendingWipe,
  readPendingWipes,
  readSessionMarker,
  wipeUserData,
  writeSessionMarker,
} from './wipe';

/**
 * Inside the signed-in frame: records whose session this browser holds. If the marker names a
 * different user (the last session ended without a sweep, e.g. the tab was closed), that user's
 * data is wiped before this one is recorded, so two accounts never share a device cache.
 */
export function SessionMarker() {
  const { user_id: userId } = useMe();
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const previous = await readSessionMarker();
        // This user is signed in again: a stale sign-out retry for them must never wipe new work.
        if ((await readPendingWipes()).includes(userId)) await clearPendingWipe(userId);
        if (previous && previous !== userId) {
          // A failed wipe is remembered (before the marker is overwritten) so /login retries it.
          await wipeUserData(previous).catch(() => markPendingWipe(previous).catch(() => {}));
        }
        if (live) await writeSessionMarker(userId);
      } catch {
        /* storage blocked: nothing is cached either */
      }
    })();
    return () => {
      live = false;
    };
  }, [userId]);
  return null;
}

/**
 * On /login: finishes a sign-out wipe that failed earlier (a storage error), so a contractor who
 * signed out never leaves their data behind. It makes no request. A session that merely EXPIRED is
 * not touched: the same user signing in again resumes their unsent reports (FR-7.2), and another
 * user signing in wipes this user's data first (`SessionMarker`).
 */
export function PendingWipe() {
  useEffect(() => {
    void (async () => {
      try {
        for (const userId of await readPendingWipes()) {
          const done = await wipeUserData(userId).then(
            () => true,
            () => false,
          );
          // Clear on success even if the page has unmounted (StrictMode, fast sign-in).
          if (done) await clearPendingWipe(userId);
        }
      } catch {
        /* storage blocked: nothing is cached either */
      }
    })();
  }, []);
  return null;
}
