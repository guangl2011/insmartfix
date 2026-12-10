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
  /**
   * Sign-out: stops the queue for good. No new flush starts and a running pass sends nothing
   * more after the request already in flight. Resolves when it has stopped.
   */
  pause(): Promise<void>;
  /** Records a stored photo file for a work order so it is deleted after its upload/completion. */
  trackPhoto(woId: string, localId: string): void;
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
    const running: { stop: (() => void) | null } = { stop: null };
    // Stored photo files per work order, deleted once uploaded (the completion needs only the
    // server photo_id) and, as a backstop, when the completion is confirmed (FR-8.1 hygiene).
    const files = new Map<string, Set<string>>();
    const forget = (woId: string, localId: string) => {
      files.get(woId)?.delete(localId);
      void services.photos.remove(localId).catch(() => {});
    };
    const offEvents = queue.subscribe((e) => {
      if (e.type === 'photo_uploaded') forget(e.woId, e.localId);
      if (e.type === 'completed')
        for (const id of [...(files.get(e.woId) ?? [])]) forget(e.woId, id);
    });
    const pause = async () => {
      running.stop?.();
      running.stop = null;
      offEvents();
      await queue.dispose();
    };
    return {
      queue,
      pause,
      trackPhoto: (woId, localId) => {
        let set = files.get(woId);
        if (!set) files.set(woId, (set = new Set()));
        set.add(localId);
      },
      start: () => {
        running.stop?.();
        running.stop = queue.start();
        return () => {
          running.stop?.();
          running.stop = null;
        };
      },
    };
  }, [api, services, userId]);

  useEffect(() => {
    if (!value) return;
    const stop = value.start();
    return () => {
      stop();
      // The session changed (or the provider unmounted): this user's queue must never send again,
      // in particular not under the NEXT user's token. `pause` disposes it for good.
      void value.pause();
    };
  }, [value]);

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
