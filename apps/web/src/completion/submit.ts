'use client';
/**
 * Submit flow of the completion form (FR-7.3, FR-7.6): validate, queue ONE completion item (its
 * Idempotency-Key is fixed when it is first queued), send, and settle into a phase the screen can
 * show. Every retry resends that item (same body, same key); only a completion the server
 * rejected for good gets a new item and a new key.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  toCompletionReport,
  validateCompletion,
  type CompletionDraft,
  type CompletionErrors,
  type FailureCode,
  type OfflineQueue,
  type QueueItem,
} from '@insmartfix/core';

export type SubmitPhase =
  | 'editing'
  | 'submitting'
  /** Saved on this device; sent when the connection returns. */
  | 'queued'
  /** Sent and failed (server error, timeout): the saved report is retried as it is. */
  | 'failed'
  /** The server refused this report (4xx): editing and submitting again makes a new report. */
  | 'rejected'
  /** A photo was refused for good (too large, wrong type, gone from the device): remove it. */
  | 'photo'
  /** The session expired; the report is kept and sent after signing in. */
  | 'auth'
  /** The job was completed already (another submit won). */
  | 'conflict'
  | 'done';

export interface SubmitState {
  phase: SubmitPhase;
  /** Validation errors to show after an attempt (empty until the first Submit). */
  errors: CompletionErrors;
  /** True once Submit has been pressed, so every field shows its error. */
  attempted: boolean;
  /** Calibration label of the confirmed completion. */
  label: string | null;
  submit: () => Promise<{ invalid: CompletionErrors | null }>;
  /** Resends the saved report (same key). */
  retry: () => Promise<void>;
  /** Drops the saved report (and its queued photos) so the form can be edited and sent anew. */
  discard: () => Promise<void>;
}

const completionOf = (items: QueueItem[], woId: string) =>
  items.find((i) => i.kind === 'complete' && i.woId === woId);
const hasFailedPhoto = (items: QueueItem[], woId: string) =>
  items.some((i) => i.kind === 'photo_upload' && i.woId === woId && !!i.lastError);
const hasDeadPhoto = (items: QueueItem[], woId: string) =>
  items.some((i) => i.kind === 'photo_upload' && i.woId === woId && i.status === 'dead');

export function useSubmit(opts: {
  queue: OfflineQueue;
  woId: string;
  draft: CompletionDraft | null;
  codes: readonly FailureCode[];
  isOnline: () => boolean;
  /** Writes the draft now (so a reload during the send loses nothing). */
  saveNow: () => Promise<boolean>;
}): SubmitState {
  const { queue, woId, draft, codes, isOnline, saveNow } = opts;
  const [phase, setPhase] = useState<SubmitPhase>('editing');
  const [attempted, setAttempted] = useState(false);
  const [label, setLabel] = useState<string | null>(null);
  const busy = useRef(false);
  const phaseRef = useRef(phase);
  const authSeen = useRef(false);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  /** Where a send attempt leaves the flow. */
  const settle = useCallback(
    (left: QueueItem | undefined, prev: SubmitPhase): SubmitPhase => {
      if (prev === 'done') return prev;
      if (!left) return 'done';
      if (left.status === 'dead')
        return left.lastError?.code === 'ALREADY_COMPLETED' ? 'conflict' : 'rejected';
      // A 401 leaves no trace on the item: the queue's `auth_required` event is the signal.
      if (authSeen.current) return 'auth';
      return left.lastError && isOnline() ? 'failed' : 'queued';
    },
    [isOnline],
  );

  useEffect(() => {
    let live = true;
    // A report queued earlier (offline, or before a reload) is still waiting for this job.
    void queue.list().then((items) => {
      if (!live || phaseRef.current !== 'editing') return;
      if (hasDeadPhoto(items, woId)) return setPhase('photo');
      const left = completionOf(items, woId);
      if (left) setPhase(settle(left, 'editing'));
    });
    const off = queue.subscribe((e) => {
      if (e.type === 'completed' && e.woId === woId) {
        setLabel(e.result.calibration_label);
        setPhase('done');
      }
      if (e.type === 'dead' && e.item.woId === woId)
        // A dead photo holds the completion back until the contractor removes it.
        setPhase((p) =>
          p === 'done' ? p : e.item.kind === 'photo_upload' ? 'photo' : settle(e.item, 'editing'),
        );
      // The photo was removed (its queued upload dropped): the way is clear again.
      if (e.type === 'changed')
        setPhase((p) => (p === 'photo' && !hasDeadPhoto(e.items, woId) ? 'editing' : p));
      if (e.type === 'auth_required') {
        authSeen.current = true;
        setPhase((p) => (p === 'done' ? p : 'auth'));
      }
    });
    return () => {
      live = false;
      off();
    };
  }, [queue, woId, settle]);

  const afterSend = useCallback(
    async (prev: SubmitPhase) => {
      const items = await queue.list();
      const left = completionOf(items, woId);
      setPhase((p) => {
        if (p === 'done' || p === 'photo') return p; // a dead photo event arrived during the send
        if (hasDeadPhoto(items, woId)) return 'photo';
        const next = settle(left, p === 'submitting' ? prev : p);
        // A photo that failed on its own holds the completion back without touching its item.
        if (next === 'queued' && isOnline() && hasFailedPhoto(items, woId)) return 'failed';
        // Nothing more to send for a job that is already completed: drop the dead item.
        if (next === 'conflict' && left) void queue.discard(left.id).catch(() => {});
        return next;
      });
    },
    [queue, woId, settle, isOnline],
  );

  const submit = useCallback(async () => {
    if (!draft || busy.current) return { invalid: null };
    busy.current = true;
    try {
      setAttempted(true);
      authSeen.current = false;
      await saveNow().catch(() => false);
      const result = validateCompletion(draft, codes);
      if (!result.valid) return { invalid: result.errors };
      setPhase('submitting');
      // The body is built, and its Idempotency-Key fixed, once, here.
      const { photo_ids: _ids, ...report } = toCompletionReport(draft, []);
      void _ids;
      await queue.enqueueCompletion(woId, report, draft.photos);
      await queue.flush();
      await afterSend('editing');
      return { invalid: null };
    } finally {
      busy.current = false;
    }
  }, [draft, codes, queue, woId, saveNow, afterSend]);

  const retry = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const prev = phaseRef.current;
    try {
      authSeen.current = false;
      setPhase('submitting');
      const mine = (await queue.list()).filter((i) => i.woId === woId);
      const left = mine.find((i) => i.kind === 'complete');
      if (left) await queue.retry(left.id);
      else await queue.flush();
      await afterSend(prev === 'submitting' ? 'queued' : prev);
    } finally {
      busy.current = false;
    }
  }, [queue, woId, afterSend]);

  const discard = useCallback(async () => {
    authSeen.current = false;
    for (const i of (await queue.list()).filter((x) => x.woId === woId)) await queue.discard(i.id);
    setPhase('editing');
  }, [queue, woId]);

  return {
    discard,
    phase,
    errors: attempted && draft ? validateCompletion(draft, codes).errors : {},
    attempted,
    label,
    submit,
    retry,
  };
}
