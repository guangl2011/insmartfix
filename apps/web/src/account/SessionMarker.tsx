'use client';
import { useEffect } from 'react';
import { createBrowserApi, type BrowserApiOptions } from '../data/browser';
import { useMe } from '../shell/IdentityProvider';
import { clearSessionMarker, readSessionMarker, wipeUserData, writeSessionMarker } from './wipe';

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
        if (previous && previous !== userId) await wipeUserData(previous).catch(() => {});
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
 * On /login: if this browser last held a session and the API now says that session is dead (401),
 * it expired or was revoked, so that user's data is wiped (policy in `wipe.ts`). Offline or a server
 * error proves nothing, so then nothing is deleted and the marker stays for the next visit. A live
 * session that merely opened /login keeps its data.
 */
export function SessionSweep({ api }: { api?: BrowserApiOptions } = {}) {
  const origin = api?.origin;
  const fetchImpl = api?.fetchImpl;
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const userId = await readSessionMarker();
        if (!userId) return;
        const res = await createBrowserApi({ origin, fetchImpl }).GET('/v1/me');
        if (!live || res.response.status !== 401) return;
        // A sign-in may have landed while the request was out: never sweep a session that moved on.
        if ((await readSessionMarker()) !== userId || !live) return;
        const wiped = await wipeUserData(userId).then(
          () => true,
          () => false,
        );
        // A failed wipe keeps the marker so the next visit retries it.
        if (wiped && (await readSessionMarker()) === userId) await clearSessionMarker();
      } catch {
        /* offline or unreachable: keep everything */
      }
    })();
    return () => {
      live = false;
    };
  }, [origin, fetchImpl]);
  return null;
}
