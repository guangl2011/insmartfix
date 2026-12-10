/**
 * Accept / decline from the detail screen (FR-4.1, FR-4.2). Both go to the `/me/*` aliases (no
 * contractor id is sent). The Idempotency-Key for an action is kept until the server answers
 * definitively, so a retry after a dropped response replays the same mutation.
 */
import {
  apiErrorInfo,
  newIdempotencyKey,
  type ApiClient,
  type components,
} from '@insmartfix/contracts';

export type WorkOrderDetail = components['schemas']['WorkOrderDetail'];
export type DeclineReason = components['schemas']['DeclineReason'];

export type AcceptOutcome =
  { kind: 'accepted'; detail: WorkOrderDetail } | { kind: 'unavailable' } | { kind: 'failed' };

export type DeclineOutcome = { kind: 'declined' } | { kind: 'unavailable' } | { kind: 'failed' };

export interface DetailActions {
  accept(woId: string): Promise<AcceptOutcome>;
  decline(woId: string, body: { reason?: DeclineReason; note?: string }): Promise<DeclineOutcome>;
}

export function createDetailActions(api: ApiClient): DetailActions {
  const keys = new Map<string, string>();
  const keyFor = (scope: string) => {
    let k = keys.get(scope);
    if (!k) {
      k = newIdempotencyKey();
      keys.set(scope, k);
    }
    return k;
  };
  const settled = (scope: string, status: number) => {
    if (status < 500) keys.delete(scope);
  };

  return {
    async accept(woId) {
      const scope = `accept:${woId}`;
      try {
        const res = await api.POST('/v1/me/accept/{wo}', {
          params: { path: { wo: woId }, header: { 'Idempotency-Key': keyFor(scope) } },
        });
        settled(scope, res.response.status);
        if (res.data) return { kind: 'accepted', detail: res.data };
        const info = apiErrorInfo(res.error);
        return res.response.status === 409 && info.code === 'OFFER_UNAVAILABLE'
          ? { kind: 'unavailable' }
          : { kind: 'failed' };
      } catch {
        return { kind: 'failed' };
      }
    },

    async decline(woId, body) {
      // A different body is a different mutation and needs its own key (else 422).
      const scope = `decline:${woId}:${body.reason ?? ''}:${body.note ?? ''}`;
      try {
        const res = await api.POST('/v1/me/decline/{wo}', {
          params: { path: { wo: woId }, header: { 'Idempotency-Key': keyFor(scope) } },
          body,
        });
        settled(scope, res.response.status);
        if (res.response.ok) return { kind: 'declined' };
        const info = apiErrorInfo(res.error);
        return res.response.status === 409 && info.code === 'OFFER_UNAVAILABLE'
          ? { kind: 'unavailable' }
          : { kind: 'failed' };
      } catch {
        return { kind: 'failed' };
      }
    },
  };
}
