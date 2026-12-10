'use client';
import { useEffect, useMemo, useState } from 'react';
import {
  createInboxSync,
  type InboxState,
  type InboxSync,
  type ScheduleResponse as CoreSchedule,
} from '@insmartfix/core';
import {
  apiErrorInfo,
  createApiClient,
  newIdempotencyKey,
  type OfferSummary,
  type ScheduleResponse,
  type WorkOrderDetail,
} from '@insmartfix/contracts';
import type { DeclineReason } from '@insmartfix/ui-web';
import { useShellPorts } from '../shell';

export type InboxController = InboxSync<OfferSummary, WorkOrderDetail>;
export type DeclineResult =
  | { kind: 'declined' }
  | { kind: 'unavailable' }
  | { kind: 'offline' }
  | { kind: 'unauthorized' }
  | { kind: 'failed' };

/** The session is gone (401). The BFF already cleared the cookie; the screen goes to /login. */
export class UnauthorizedError extends Error {
  override readonly name = 'UnauthorizedError';
}

export interface InboxSyncDeps {
  /** Browser fetch to the same-origin BFF; tests inject one with an absolute base URL. */
  fetchImpl?: (request: Request) => Promise<Response>;
  /** `/api` origin; default `window.location.origin`. */
  origin?: string;
  /** The session is gone (401): stop polling and send the user to sign in (FR-1.2). */
  onUnauthorized?: () => void;
}

/**
 * The inbox sync controller (FR-2.5, FR-2.6) over the same-origin BFF. The server resolves the
 * contractor from the session, so no id is ever sent; every mutation carries one Idempotency-Key.
 */
export function useInboxSync(initial: ScheduleResponse, deps: InboxSyncDeps = {}) {
  const ports = useShellPorts();
  const onUnauthorized = deps.onUnauthorized;
  const [state, setState] = useState<InboxState<OfferSummary> | null>(null);
  const { controller, decline } = useMemo(() => {
    const origin =
      deps.origin ?? (typeof window === 'undefined' ? 'http://localhost' : window.location.origin);
    const api = createApiClient({
      baseUrl: `${origin}/api`,
      fetch: deps.fetchImpl ?? ((request) => fetch(request)),
    });
    // One key per logical mutation, reused on a retry after a thrown error or 5xx (D12) and
    // dropped on a definitive answer, so the server replays the original result.
    const keys = new Map<string, string>();
    const keyFor = (scope: string) => {
      let k = keys.get(scope);
      if (!k) keys.set(scope, (k = newIdempotencyKey()));
      return k;
    };
    const settled = (scope: string, status: number) => {
      if (status < 500) keys.delete(scope);
    };
    const controller: InboxController = createInboxSync<OfferSummary, WorkOrderDetail>({
      fetchSchedule: async () => {
        const res = await api.GET('/v1/me/schedule', { cache: 'no-store' });
        if (res.response.status === 401) throw new UnauthorizedError();
        if (!res.data) throw new Error(`schedule ${res.response.status}`);
        return res.data as CoreSchedule<OfferSummary>;
      },
      // Server-authoritative accept (FR-4.1): one key per tap, replayed by the server on a retry.
      accept: async (woId) => {
        const scope = `accept:${woId}`;
        const res = await api.POST('/v1/me/accept/{wo}', {
          params: { path: { wo: woId }, header: { 'Idempotency-Key': keyFor(scope) } },
        });
        settled(scope, res.response.status);
        if (res.data) return { ok: true, detail: res.data };
        const info = apiErrorInfo(res.error);
        return {
          ok: false,
          status: res.response.status,
          code: info.code ?? undefined,
          reason: info.reason ?? undefined,
        };
      },
      clock: ports.clock,
      visibility: ports.visibility,
      connectivity: ports.connectivity,
      serverClock: ports.clock,
    });
    const decline = async (
      woId: string,
      body: { reason?: DeclineReason; note?: string } = {},
    ): Promise<DeclineResult> => {
      if (!ports.connectivity.isOnline()) return { kind: 'offline' };
      // A different body is a different mutation and needs its own key.
      const scope = `decline:${woId}:${body.reason ?? ''}:${body.note ?? ''}`;
      let res;
      try {
        res = await api.POST('/v1/me/decline/{wo}', {
          params: { path: { wo: woId }, header: { 'Idempotency-Key': keyFor(scope) } },
          body,
        });
      } catch {
        return { kind: 'failed' };
      }
      settled(scope, res.response.status);
      if (res.response.status === 401) return { kind: 'unauthorized' };
      if (res.response.ok) {
        void controller.refresh();
        return { kind: 'declined' };
      }
      if (res.response.status === 409) {
        // Already expired or reassigned: same refresh as a stale accept.
        void controller.refresh();
        return { kind: 'unavailable' };
      }
      return { kind: 'failed' };
    };
    return { controller, decline };
    // The controller lives as long as the ports (and the stable router callback) do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ports]);

  useEffect(() => {
    const offState = controller.subscribe((next) => {
      setState(next);
      if (next.error instanceof UnauthorizedError) {
        controller.stop();
        onUnauthorized?.();
      }
    });
    controller.start();
    return () => {
      offState();
      controller.stop();
    };
  }, [controller, onUnauthorized]);

  // Until the first successful poll, show what the server rendered (also the "last list" when the
  // very first poll fails); afterwards the controller's list, which survives later failures.
  const live = state !== null && state.lastUpdatedAt !== null ? state : null;
  return {
    controller,
    decline,
    offers: live ? [...live.offers] : initial.offers,
    active: live ? [...live.active] : initial.active,
    voice: live ? [...live.voiceBookings] : (initial.voice_bookings ?? []),
    status: state?.status ?? ('ready' as const),
    refreshing: state?.refreshing ?? false,
  };
}
