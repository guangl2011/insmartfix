/**
 * Lifecycle transitions (FR-6.1–6.4, D§6.5): `POST /v1/workorders/{wo}/transition`. Every advance
 * is an append-only memory event; Undo appends a CORRECTION that points at the advance (history is
 * corrected forward, never edited). The stage shown is the server's answer, never a local guess.
 * One Idempotency-Key per mutation, kept until the server answers definitively so a retry after a
 * dropped response replays the same event instead of writing a second one.
 */
import {
  apiErrorInfo,
  newIdempotencyKey,
  type ApiClient,
  type components,
} from '@insmartfix/contracts';

export type LifecycleStage = components['schemas']['LifecycleStage'];
export type LifecycleEvent = components['schemas']['LifecycleEvent'];

export type TransitionOutcome =
  | {
      kind: 'ok';
      stage: LifecycleStage | null;
      /** The event this call appended (the Undo target after an advance). */
      eventId: string;
      history: LifecycleEvent[];
    }
  /** 409 INVALID_TRANSITION: the server's state moved on (another device, or too late to undo). */
  | { kind: 'conflict' }
  | { kind: 'failed' };

export interface LifecycleActions {
  advance(woId: string, stage: LifecycleStage): Promise<TransitionOutcome>;
  undo(woId: string, eventId: string): Promise<TransitionOutcome>;
}

export function createLifecycleActions(api: ApiClient): LifecycleActions {
  const keys = new Map<string, string>();
  const send = async (
    woId: string,
    scope: string,
    body: components['schemas']['TransitionRequest'],
  ): Promise<TransitionOutcome> => {
    let key = keys.get(scope);
    if (!key) keys.set(scope, (key = newIdempotencyKey()));
    try {
      const res = await api.POST('/v1/workorders/{wo}/transition', {
        params: { path: { wo: woId }, header: { 'Idempotency-Key': key } },
        body,
      });
      if (res.response.status < 500) keys.delete(scope);
      if (res.data)
        return {
          kind: 'ok',
          stage: res.data.lifecycle_stage,
          eventId: res.data.event_id,
          history: res.data.history,
        };
      const info = apiErrorInfo(res.error);
      return res.response.status === 409 && info.code === 'INVALID_TRANSITION'
        ? { kind: 'conflict' }
        : { kind: 'failed' };
    } catch {
      return { kind: 'failed' };
    }
  };
  return {
    advance: (woId, stage) => send(woId, `advance:${woId}:${stage}`, { action: 'advance', stage }),
    undo: (woId, eventId) =>
      send(woId, `undo:${woId}:${eventId}`, { action: 'undo', corrects_event_id: eventId }),
  };
}
