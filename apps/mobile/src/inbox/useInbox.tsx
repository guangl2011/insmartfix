/**
 * Inbox data (FR-2.1, FR-2.5): the core inbox sync controller over `GET /v1/me/schedule` (the
 * server resolves the contractor from the token; no id is sent). It refetches every 20 s while
 * the app is foregrounded and on AppState → active / reconnect. Accept, decline and the offline
 * banner are wired in M5-T5 on this same controller.
 */
import { createInboxSync, type InboxSync, type ScheduleResponse } from '@insmartfix/core';
import { apiErrorInfo, newIdempotencyKey, type components } from '@insmartfix/contracts';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useSession } from '../auth';
import { useServices } from '../data';
import type { OfferSummary } from './OfferCard';

export type DeclineReason = components['schemas']['DeclineReason'];
export type WorkOrderDetail = components['schemas']['WorkOrderDetail'];
export type InboxController = InboxSync<OfferSummary, WorkOrderDetail>;

export type DeclineResult =
  { kind: 'declined' } | { kind: 'unavailable' } | { kind: 'offline' } | { kind: 'failed' };

interface InboxContextValue {
  controller: InboxController;
  /** Declines an offer (FR-4.2); reason and note are optional ("Skip" sends neither). */
  decline(woId: string, body?: { reason?: DeclineReason; note?: string }): Promise<DeclineResult>;
}

const InboxContext = createContext<InboxContextValue | null>(null);

export function InboxProvider({ children }: { children: ReactNode }) {
  const { api } = useSession();
  const services = useServices();
  const value = useMemo<InboxContextValue>(() => {
    const controller = createInboxSync<OfferSummary, WorkOrderDetail>({
      fetchSchedule: async () => {
        const res = await api.GET('/v1/me/schedule');
        if (!res.data) throw new Error(`schedule ${res.response.status}`);
        return res.data as ScheduleResponse<OfferSummary>;
      },
      // Server-authoritative accept (FR-4.1). One key per tap; the server replays it on a retry.
      accept: async (woId) => {
        const res = await api.POST('/v1/me/accept/{wo}', {
          params: { path: { wo: woId }, header: { 'Idempotency-Key': newIdempotencyKey() } },
        });
        if (res.data) return { ok: true, detail: res.data };
        const info = apiErrorInfo(res.error);
        return {
          ok: false,
          status: res.response.status,
          code: info.code ?? undefined,
          reason: info.reason ?? undefined,
        };
      },
      clock: services.clock,
      visibility: services.visibility,
      connectivity: services.connectivity,
      serverClock: services.clock,
    });
    const decline: InboxContextValue['decline'] = async (woId, body = {}) => {
      if (!services.connectivity.isOnline()) return { kind: 'offline' };
      let res;
      try {
        res = await api.POST('/v1/me/decline/{wo}', {
          params: { path: { wo: woId }, header: { 'Idempotency-Key': newIdempotencyKey() } },
          body,
        });
      } catch {
        return { kind: 'failed' };
      }
      if (res.response.ok) {
        void controller.refresh();
        return { kind: 'declined' };
      }
      if (res.response.status === 409) {
        // The offer already moved on (expired / reassigned): same toast and refresh as accept.
        void controller.refresh();
        return { kind: 'unavailable' };
      }
      return { kind: 'failed' };
    };
    return { controller, decline };
  }, [api, services]);
  const { controller } = value;
  useEffect(() => {
    controller.start();
    return () => controller.stop();
  }, [controller]);
  return <InboxContext.Provider value={value}>{children}</InboxContext.Provider>;
}

function useInboxContext(): InboxContextValue {
  const c = useContext(InboxContext);
  if (!c) throw new Error('useInbox*() outside <InboxProvider>');
  return c;
}

export function useInboxController(): InboxController {
  return useInboxContext().controller;
}

export function useInbox() {
  const { controller, decline } = useInboxContext();
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  return { state, controller, decline };
}
