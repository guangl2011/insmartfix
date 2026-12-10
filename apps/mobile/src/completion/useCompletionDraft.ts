/**
 * The completion draft (FR-7.2, T-COMP-3): autosaved on every change (debounced 300 ms by the core
 * store), flushed whenever the app is backgrounded so it survives a kill, and restored on open.
 * Keyed by user + work order; never sent anywhere until submit.
 */
import {
  createDraftStore,
  emptyCompletionDraft,
  type CompletionDraft,
  type DraftStore,
} from '@insmartfix/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from '../auth';
import { useServices, type AppServices } from '../data';

const stores = new WeakMap<AppServices['storage'], DraftStore<CompletionDraft>>();

/** One store per storage instance, flushing on AppState background for the life of the process. */
export function getDraftStore(services: Pick<AppServices, 'storage' | 'visibility'>) {
  let store = stores.get(services.storage);
  if (!store) {
    store = createDraftStore<CompletionDraft>(services.storage);
    store.bindVisibility(services.visibility);
    stores.set(services.storage, store);
  }
  return store;
}

export interface UseCompletionDraft {
  draft: CompletionDraft | null;
  /** True once, when a saved draft was found on open ("Restored your draft."). */
  restored: boolean;
  /** Applies a change and schedules the autosave. */
  update(patch: Partial<CompletionDraft>): void;
  /** Writes pending changes now. */
  flush(): Promise<void>;
}

export function useCompletionDraft(woId: string): UseCompletionDraft {
  const services = useServices();
  const { user } = useSession();
  const userId = user?.user_id ?? '';
  const store = getDraftStore(services);
  const [draft, setDraft] = useState<CompletionDraft | null>(null);
  const [restored, setRestored] = useState(false);
  const latest = useRef<CompletionDraft | null>(null);

  useEffect(() => {
    // Never load or persist without a signed-in user (no draft under an empty key).
    if (!userId) return;
    let live = true;
    void store
      .load(userId, woId)
      .catch(() => null)
      .then((stored) => {
        if (!live) return;
        const d = { ...emptyCompletionDraft(user?.name ?? ''), ...(stored?.data ?? {}) };
        latest.current = d;
        setDraft(d);
        setRestored(!!stored);
      });
    return () => {
      live = false;
      void store.flush().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per (user, work order)
  }, [store, userId, woId]);

  const update = useCallback(
    (patch: Partial<CompletionDraft>) => {
      const base = latest.current;
      if (!base || !userId) return;
      const next = { ...base, ...patch };
      latest.current = next;
      setDraft(next);
      store.save(userId, woId, next);
    },
    [store, userId, woId],
  );

  return { draft, restored, update, flush: () => store.flush() };
}
