'use client';
import { useEffect, useMemo } from 'react';
import {
  createOfflineQueue,
  queueKey,
  type ConnectivityPort,
  type OfflineQueue,
  type StoragePort,
  type VisibilityPort,
} from '@insmartfix/core';
import { newIdempotencyKey } from '@insmartfix/contracts';
import { createBrowserApi, type BrowserApiOptions } from '../data/browser';
import { createLocalStorage } from '../adapters';
import { createQueueTransport } from '../adapters/queue';
import { getPhotoStore, type PhotoStore } from '../adapters/photos';
import { useShellPorts } from '../shell';
import { getDraftStore } from './draftStore';

export interface LiveQueueDeps {
  api?: BrowserApiOptions;
  photos?: PhotoStore;
  storage?: StoragePort;
}

interface Live {
  userId: string;
  queue: OfflineQueue;
  photos: PhotoStore;
  offPhotos: () => void;
  /** How many mounted components want the queue running (screen + runner); one `start()`. */
  users: number;
  stop: (() => void) | null;
  /** Set once the queue is retired: its transport must not start another request. */
  retired: boolean;
}

let live: Live | null = null;
/**
 * Queues that were retired (sign-out, user switch) and may still have a request in flight. A wipe
 * waits for these, so a late response cannot write the user's queue back after the wipe.
 */
const retiring = new Set<{ l: Live; done: Promise<void> }>();

/** Stops a queue for good; resolves when its request in flight has settled. */
function retire(l: Live): Promise<void> {
  l.retired = true;
  l.offPhotos();
  l.stop?.();
  l.stop = null;
  const done = l.queue.dispose().catch(() => {});
  const entry = { l, done };
  retiring.add(entry);
  void done.then(() => retiring.delete(entry));
  return done;
}

function create(
  userId: string,
  ports: { connectivity: ConnectivityPort; visibility: VisibilityPort },
  deps: LiveQueueDeps,
): Live {
  const photos = deps.photos ?? getPhotoStore();
  const queue = createOfflineQueue({
    userId,
    storage: deps.storage ?? createLocalStorage(),
    transport: createQueueTransport(createBrowserApi(deps.api), photos, userId, () => !l.retired),
    connectivity: ports.connectivity,
    visibility: ports.visibility,
    // The draft is cleared only after the server confirmed the completion (FR-7.2).
    drafts: { clear: (uid, woId) => getDraftStore().clear(uid, woId) },
    generateKey: newIdempotencyKey,
  });
  // The stored copies are not needed once the server has the completion (they stay until then so
  // previews survive a reload).
  const offPhotos = queue.subscribe((e) => {
    if (e.type === 'completed') void photos.removeForWorkOrder(userId, e.woId).catch(() => {});
  });
  const l: Live = { userId, queue, photos, offPhotos, users: 0, stop: null, retired: false };
  return l;
}

/**
 * The one queue of this tab, for the signed-in user. A different user gets a fresh queue and the
 * old one is disposed first, so nothing of the old user is ever sent under the new session.
 */
export function getLiveQueue(
  userId: string,
  ports: { connectivity: ConnectivityPort; visibility: VisibilityPort },
  deps: LiveQueueDeps = {},
): { queue: OfflineQueue; photos: PhotoStore } {
  // A server render must never leave a process-wide queue behind (it would outlive the request).
  if (typeof window === 'undefined') return create(userId, ports, deps);
  if (live && live.userId !== userId) {
    // The old user's queue is retired, and tracked, so their wipe waits for its request in flight.
    const old = live;
    live = null;
    void retire(old);
  }
  live ??= create(userId, ports, deps);
  return live;
}

/** Stops the queue for good (sign-out, user switch). */
export async function disposeLiveQueue(): Promise<void> {
  const l = live;
  live = null;
  if (!l) return;
  await retire(l);
}

/**
 * Sign-out step 0: stops the user's queue sending BEFORE the logout request, so nothing goes out
 * while the session is being ended. Returns `resume`, to call if the logout fails and the user
 * stays signed in.
 */
export function pauseLiveQueue(userId: string): { settled: Promise<void>; resume: () => void } {
  const l = live?.userId === userId ? live : null;
  if (!l) return { settled: Promise.resolve(), resume: () => {} };
  // `pause()` blocks every new send at once; the promise only says when the request already in
  // flight has finished, which sign-out must not wait for (a hung upload would stall it).
  const settled = l.queue.pause().catch(() => {});
  return {
    settled,
    resume: () => {
      void l.queue.resume().catch(() => {});
    },
  };
}

/** How long a wipe or sign-out waits for a request in flight before it carries on. */
export const QUEUE_SETTLE_MS = 3000;

const settleOrTimeout = (p: Promise<unknown>) =>
  Promise.race([p, new Promise<void>((r) => setTimeout(r, QUEUE_SETTLE_MS))]);

/**
 * Sign-out (FR-8.1, M4-T11): forgets everything queued for the user, including stored photos.
 * Safe when no queue was ever created in this tab: the persisted copy is cleared too.
 */
export async function wipeQueueForUser(
  userId: string,
  ports: { connectivity: ConnectivityPort; visibility: VisibilityPort },
  deps: LiveQueueDeps = {},
): Promise<void> {
  const l = live?.userId === userId ? live : create(userId, ports, deps);
  if (l !== live) l.offPhotos();
  await l.queue.clearAll();
  await l.photos.removeAll(userId);
  if (l === live) await disposeLiveQueue();
}

export function resetLiveQueueForTests(): void {
  live?.offPhotos();
  live?.stop?.();
  live = null;
  retiring.clear();
}

/** The user's queue, started (flushes on reconnect and when the tab is visible again). */
export function useLiveQueue(userId: string, deps: LiveQueueDeps = {}) {
  const { connectivity, visibility } = useShellPorts();
  const value = useMemo(
    () => getLiveQueue(userId, { connectivity, visibility }, deps),
    // deps are fixed for a mounted tree (tests inject them once)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, connectivity, visibility],
  );
  // One `start()` shared by every user of the queue: stopping it when the form closes would also
  // cancel the retry timer that the runner (still mounted) depends on.
  useEffect(() => {
    const l = live;
    if (!l || l.queue !== value.queue) return;
    l.users += 1;
    l.stop ??= l.queue.start();
    return () => {
      l.users -= 1;
      if (l.users === 0) {
        l.stop?.();
        l.stop = null;
      }
    };
  }, [value]);
  return value;
}

/**
 * Sign-out / a different user signing in (FR-8.1): once the session is gone, forgets this user's queue. A live
 * queue is cleared (waits for the request in flight, records nothing after it) and disposed, so
 * nothing is sent or written back; the user's stored photos are deleted either way.
 */
export async function wipeLiveQueue(userId: string): Promise<void> {
  // Every instance of this user: the live one and any retired one still finishing a request
  // (a user switch retires the old queue without waiting for it).
  const targets = new Set<Live>();
  if (live?.userId === userId) targets.add(live);
  for (const e of retiring) if (e.l.userId === userId) targets.add(e.l);
  const photos = [...targets][0]?.photos ?? getPhotoStore();
  // A request that never answers must not stall sign-out: after a short wait the wipe carries on.
  // The queue is already disposed, so its late answer writes nothing, and the persisted keys are
  // deleted by the caller afterwards.
  const steps = [...targets].map(async (l) => {
    if (l === live)
      await settleOrTimeout(disposeLiveQueue()); // stop new sends first
    else await settleOrTimeout([...retiring].find((e) => e.l === l)?.done ?? Promise.resolve());
    await settleOrTimeout(l.queue.clearAll()); // then forget everything it held
  });
  const results = await Promise.allSettled([...steps, photos.removeAll(userId)]);
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
}

/** Work orders with a completion waiting in the user's queue (sent or not yet confirmed). */
export async function queuedCompletionWoIds(userId: string): Promise<string[]> {
  const items = live?.userId === userId ? await live.queue.list() : readStoredQueue(userId);
  return items.flatMap((i) => (i.kind === 'complete' ? [i.woId] : []));
}

function readStoredQueue(userId: string): Array<{ kind: string; woId: string }> {
  try {
    const raw = window.localStorage.getItem(queueKey(userId));
    const parsed = raw ? (JSON.parse(raw) as { items?: unknown }) : null;
    return Array.isArray(parsed?.items)
      ? (parsed.items as Array<{ kind: string; woId: string }>)
      : [];
  } catch {
    throw new Error('Unreadable queue');
  }
}
