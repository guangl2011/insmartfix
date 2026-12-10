/**
 * The offline queue for the signed-in user (FR-7.3, FR-7.7): photos and completions persist in app
 * storage, flush on reconnect and on foreground, and survive a kill. One instance per user; it is
 * created when a session exists and torn down on sign-out.
 */
import {
  createOfflineQueue,
  type OfflineQueue,
  type QueueEvent,
  type QueueItem,
} from '@insmartfix/core';
import { newIdempotencyKey } from '@insmartfix/contracts';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSession } from '../auth';
import { getDraftStore } from '../completion/useCompletionDraft';
import { useServices } from '../data';
import { createQueueTransport } from './transport';

export interface QueueApi {
  queue: OfflineQueue;
  /** Starts flushing on reconnect / foreground; returns the stop function. */
  start(): () => void;
  /** Stops flushing (no new network work); used before the sign-out logout call. */
  pause(): void;
}

const QueueContext = createContext<QueueApi | null>(null);

export function QueueProvider({ children }: { children: ReactNode }) {
  const { api, user } = useSession();
  const services = useServices();
  const userId = user?.user_id ?? null;

  const value = useMemo<QueueApi | null>(() => {
    if (!userId) return null;
    const drafts = getDraftStore(services);
    const queue = createOfflineQueue({
      userId,
      storage: services.storage,
      transport: createQueueTransport(api, services.photos),
      connectivity: services.connectivity,
      visibility: services.visibility,
      // The draft is cleared only after the server confirmed the completion (FR-7.2).
      drafts: { clear: (uid, woId) => drafts.clear(uid, woId) },
      generateKey: newIdempotencyKey,
    });
    let stop: (() => void) | null = null;
    const pause = () => {
      stop?.();
      stop = null;
    };
    return {
      queue,
      pause,
      start: () => {
        pause();
        stop = queue.start();
        return pause;
      },
    };
  }, [api, services, userId]);

  useEffect(() => value?.start(), [value]);

  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

/** The signed-in user's queue, or null while signed out. */
export function useQueue(): QueueApi | null {
  return useContext(QueueContext);
}

/** Live pending items (for the "queued" banner). */
export function useQueueItems(): QueueItem[] {
  const q = useQueue();
  const [items, setItems] = useState<QueueItem[]>([]);
  useEffect(() => {
    if (!q) return;
    let live = true;
    const load = () => void q.queue.list().then((l) => live && setItems(l));
    load();
    const off = q.queue.subscribe((e: QueueEvent) => {
      if (e.type === 'changed') setItems(e.items);
    });
    return () => {
      live = false;
      off();
    };
  }, [q]);
  return q ? items : [];
}
