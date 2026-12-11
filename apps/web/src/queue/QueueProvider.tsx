'use client';
/**
 * The offline queue for the signed-in user (FR-7.3, FR-7.7): photos and completions persist in
 * localStorage / IndexedDB, flush on reconnect and when the tab becomes visible, and survive a
 * reload. One instance per user; torn down when the user or provider goes away, and it never sends
 * again after that (so never under the next user's session).
 */
import {
  createOfflineQueue,
  type OfflineQueue,
  type QueueEvent,
  type QueueItem,
  type QueueTransport,
  type StoragePort,
} from '@insmartfix/core';
import { newIdempotencyKey } from '@insmartfix/contracts';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createBrowserApi, type BrowserApiOptions } from '../data/browser';
import { createIdbPhotoStore, createLocalStorage, type PhotoStore } from '../adapters';
import { getDraftStore } from '../completion/draftStore';
import { useMaybeMe, useShellPorts } from '../shell';
import { createQueueTransport } from './transport';

export interface QueueApi {
  queue: OfflineQueue;
  photos: PhotoStore;
  userId: string;
}

/** Test seams: everything defaults to the browser's own. */
export interface QueueDeps {
  storage?: StoragePort;
  photos?: PhotoStore;
  transport?: QueueTransport;
  api?: BrowserApiOptions;
}

const QueueContext = createContext<QueueApi | null>(null);

export function QueueProvider({ children, deps }: { children: ReactNode; deps?: QueueDeps }) {
  const me = useMaybeMe();
  const ports = useShellPorts();
  const userId = me?.user_id ?? null;

  const value = useMemo<QueueApi | null>(() => {
    if (!userId) return null;
    const photos = deps?.photos ?? createIdbPhotoStore();
    const queue = createOfflineQueue({
      userId,
      storage: deps?.storage ?? createLocalStorage(),
      transport:
        deps?.transport ?? createQueueTransport(createBrowserApi(deps?.api), photos, userId),
      connectivity: ports.connectivity,
      visibility: ports.visibility,
      // The draft is cleared only after the server confirmed the completion (FR-7.2).
      drafts: { clear: (uid, woId) => getDraftStore().clear(uid, woId) },
      generateKey: newIdempotencyKey,
    });
    // The stored photos of a job go once its completion is confirmed (the form still shows them
    // until then, so an uploaded photo's thumbnail does not vanish).
    queue.subscribe((e) => {
      if (e.type === 'completed') void photos.removeJob(userId, e.woId).catch(() => {});
    });
    return { queue, photos, userId };
    // `deps` are fixed for the life of a provider (tests only).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, ports]);

  useEffect(() => {
    if (!value) return;
    const stop = value.queue.start();
    return () => {
      stop();
      void value.queue.dispose();
    };
  }, [value]);

  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

/** The signed-in user's queue, or null while signed out. */
export function useQueue(): QueueApi | null {
  return useContext(QueueContext);
}

/** Live queue items (for the queued and failed notices). */
export function useQueueItems(): QueueItem[] {
  const q = useQueue();
  const [items, setItems] = useState<QueueItem[]>([]);
  useEffect(() => {
    if (!q) return;
    let live = true;
    void q.queue.list().then((l) => live && setItems(l));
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
