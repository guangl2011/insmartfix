/**
 * Work-order detail data (FR-3.8, T-WO-6): `GET /v1/workorders/{wo}` with the last good packet kept
 * on the device, so a contractor with no signal still sees the briefing they fetched. The cache is
 * keyed by user (never shown to another account) and lives in app storage, not the keychain.
 */
import type { components } from '@insmartfix/contracts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSession } from '../auth';
import { useServices } from '../data';

type WorkOrderDetail = components['schemas']['WorkOrderDetail'];

export type WorkOrderView =
  | { status: 'loading' }
  /** `offline`: showing the last fetched copy because the server can't be reached. */
  | { status: 'ready'; detail: WorkOrderDetail; offline: boolean }
  | { status: 'error' }
  /** 403 / 404: not (or no longer) this contractor's work order. */
  | { status: 'gone' };

/** Cache key prefix for one user's work orders (cleared on sign-out, FR-8.1). */
export const detailCachePrefix = (userId: string) => `wo:${encodeURIComponent(userId)}:`;

export function useWorkOrder(woId: string) {
  const { api, user } = useSession();
  const { storage, connectivity, visibility } = useServices();
  const userId = user?.user_id ?? '';
  const [view, setView] = useState<WorkOrderView>({ status: 'loading' });
  const [retrying, setRetrying] = useState(false);
  const key = `${detailCachePrefix(userId)}${encodeURIComponent(woId)}`;

  const readCache = useCallback(async (): Promise<WorkOrderDetail | null> => {
    try {
      const raw = await storage.get(key);
      return raw ? (JSON.parse(raw) as { detail: WorkOrderDetail }).detail : null;
    } catch {
      return null;
    }
  }, [storage, key]);

  const store = useCallback(
    (detail: WorkOrderDetail) => {
      storage.set(key, JSON.stringify({ detail })).catch(() => {});
    },
    [storage, key],
  );

  const fetchView = useCallback(async (): Promise<WorkOrderView> => {
    if (!connectivity.isOnline()) {
      const cached = await readCache();
      return cached ? { status: 'ready', detail: cached, offline: true } : { status: 'error' };
    }
    try {
      const res = await api.GET('/v1/workorders/{wo}', { params: { path: { wo: woId } } });
      if (res.data) {
        const detail = res.data as WorkOrderDetail;
        store(detail);
        return { status: 'ready', detail, offline: false };
      }
      if (res.response.status === 403 || res.response.status === 404) return { status: 'gone' };
      return { status: 'error' };
    } catch {
      // The request never reached the server: treat it as offline and fall back to the last copy.
      const cached = await readCache();
      return cached ? { status: 'ready', detail: cached, offline: true } : { status: 'error' };
    }
  }, [api, connectivity, readCache, store, woId]);

  /** A failed background refresh never replaces a packet that is already on screen. */
  const apply = useCallback((next: WorkOrderView) => {
    setView((prev) => (next.status === 'error' && prev.status === 'ready' ? prev : next));
  }, []);

  useEffect(() => {
    let live = true;
    const refresh = () => {
      void fetchView().then((v) => {
        if (live) apply(v);
      });
    };
    refresh();
    const offConnectivity = connectivity.subscribe((online) => {
      if (online) refresh();
      else
        setView((prev) =>
          prev.status === 'ready' ? { status: 'ready', detail: prev.detail, offline: true } : prev,
        );
    });
    const offVisibility = visibility.subscribe((visible) => {
      if (visible) refresh();
    });
    return () => {
      live = false;
      offConnectivity();
      offVisibility();
    };
  }, [fetchView, apply, connectivity, visibility]);

  const retry = useCallback(async () => {
    setRetrying(true);
    const v = await fetchView();
    setRetrying(false);
    setView(v);
  }, [fetchView]);

  /** Replaces the view with a detail we already hold (the accept response, T-ACC-1). */
  const setDetail = useCallback(
    (detail: WorkOrderDetail) => {
      store(detail);
      setView({ status: 'ready', detail, offline: false });
    },
    [store],
  );

  return useMemo(() => ({ view, retry, retrying, setDetail }), [view, retry, retrying, setDetail]);
}
