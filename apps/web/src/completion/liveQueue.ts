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
}

let live: Live | null = null;

function create(
  userId: string,
  ports: { connectivity: ConnectivityPort; visibility: VisibilityPort },
  deps: LiveQueueDeps,
): Live {
  const photos = deps.photos ?? getPhotoStore();
  const queue = createOfflineQueue({
    userId,
    storage: deps.storage ?? createLocalStorage(),
    transport: createQueueTransport(createBrowserApi(deps.api), photos, userId),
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
  return { userId, queue, photos, offPhotos, users: 0, stop: null };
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
  if (live && live.userId !== userId) void disposeLiveQueue();
  live ??= create(userId, ports, deps);
  return live;
}

/** Stops the queue for good (sign-out, user switch). */
export async function disposeLiveQueue(): Promise<void> {
  const l = live;
  live = null;
  if (!l) return;
  l.offPhotos();
  l.stop?.();
  l.stop = null;
  await l.queue.dispose();
}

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
  const l = live?.userId === userId ? live : null;
  const photos = l?.photos ?? getPhotoStore();
  const results = await Promise.allSettled([
    l ? l.queue.clearAll().then(() => disposeLiveQueue()) : Promise.resolve(),
    photos.removeAll(userId),
  ]);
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
