/**
 * Inbox data (FR-2.1, FR-2.5): the core inbox sync controller over `GET /v1/me/schedule` (the
 * server resolves the contractor from the token; no id is sent). It refetches every 20 s while
 * the app is foregrounded and on AppState → active / reconnect. Accept, decline and the offline
 * banner are wired in M5-T5 on this same controller.
 */
import {
  createInboxSync,
  type InboxState,
  type InboxSync,
  type ScheduleResponse,
} from '@insmartfix/core';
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

export type InboxController = InboxSync<OfferSummary, unknown>;

const InboxContext = createContext<InboxController | null>(null);

export function InboxProvider({ children }: { children: ReactNode }) {
  const { api } = useSession();
  const services = useServices();
  const controller = useMemo<InboxController>(
    () =>
      createInboxSync<OfferSummary, unknown>({
        fetchSchedule: async () => {
          const res = await api.GET('/v1/me/schedule');
          if (!res.data) throw new Error(`schedule ${res.response.status}`);
          return res.data as ScheduleResponse<OfferSummary>;
        },
        // Accept lands in M5-T5; until then the controller is read-only.
        accept: async () => ({ ok: false, status: 501, code: 'NOT_IMPLEMENTED' }),
        clock: services.clock,
        visibility: services.visibility,
        connectivity: services.connectivity,
        serverClock: services.clock,
      }),
    [api, services],
  );
  useEffect(() => {
    controller.start();
    return () => controller.stop();
  }, [controller]);
  return <InboxContext.Provider value={controller}>{children}</InboxContext.Provider>;
}

export function useInboxController(): InboxController {
  const c = useContext(InboxContext);
  if (!c) throw new Error('useInboxController() outside <InboxProvider>');
  return c;
}

export function useInbox(): { state: InboxState<OfferSummary>; controller: InboxController } {
  const controller = useInboxController();
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  return { state, controller };
}
