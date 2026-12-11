'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  COMPLETION_LIMITS,
  emptyCompletionDraft,
  type CompletionDraft,
  type DraftPart,
  type DraftPhoto,
} from '@insmartfix/core';
import { useShellPorts } from '../shell';
import { getDraftStore } from './draftStore';

/** Stored JSON is untrusted (older build, edited, truncated): keep only what has the right shape. */
export function coerceDraft(data: unknown, technicianId: string): CompletionDraft {
  const base = emptyCompletionDraft(technicianId);
  if (typeof data !== 'object' || data === null) return base;
  const d = data as Record<string, unknown>;
  const parts: DraftPart[] = Array.isArray(d.parts_used)
    ? d.parts_used.flatMap((p): DraftPart[] => {
        if (typeof p !== 'object' || p === null) return [];
        const r = p as Record<string, unknown>;
        if (typeof r.description !== 'string') return [];
        return [
          {
            description: r.description,
            qty: typeof r.qty === 'number' ? r.qty : Number.NaN,
            ...(typeof r.part_code === 'string' ? { part_code: r.part_code } : {}),
          },
        ];
      })
    : [];
  return {
    failure_code: typeof d.failure_code === 'string' ? d.failure_code : null,
    actual_fault_matched:
      typeof d.actual_fault_matched === 'boolean' ? d.actual_fault_matched : null,
    parts_used: parts,
    labor_hours:
      typeof d.labor_hours === 'number' && !Number.isNaN(d.labor_hours) ? d.labor_hours : null,
    notes: typeof d.notes === 'string' ? d.notes : '',
    technician_id:
      typeof d.technician_id === 'string' && d.technician_id ? d.technician_id : technicianId,
    photos: Array.isArray(d.photos)
      ? d.photos
          .flatMap((p): DraftPhoto[] => {
            if (typeof p !== 'object' || p === null) return [];
            const r = p as Record<string, unknown>;
            if (typeof r.local_id !== 'string' || !r.local_id) return [];
            return [
              {
                local_id: r.local_id,
                ...(typeof r.photo_id === 'string' ? { photo_id: r.photo_id } : {}),
              },
            ];
          })
          .slice(0, COMPLETION_LIMITS.photosMax)
      : base.photos,
  };
}

export interface CompletionDraftState {
  /** Null until the stored draft has been read (render a skeleton). */
  draft: CompletionDraft | null;
  /** True when this draft came from storage, so the screen can say so. */
  restored: boolean;
  /** Applies a patch, or a function of the latest draft (so quick successive edits never clash). */
  update: (
    patch: Partial<CompletionDraft> | ((d: CompletionDraft) => Partial<CompletionDraft>),
  ) => void;
  /** Writes now. Resolves false if the device refused the write. */
  saveNow: () => Promise<boolean>;
}

/**
 * The completion draft for one job (FR-7.2): restored on open, saved on every change (debounced
 * 300 ms by core), flushed when the page is hidden or the screen closes. It never validates.
 */
export function useCompletionDraft(
  userId: string,
  woId: string,
  technicianId: string,
): CompletionDraftState {
  const { visibility } = useShellPorts();
  const [state, setState] = useState<{ draft: CompletionDraft; restored: boolean } | null>(null);
  const ref = useRef<CompletionDraft | null>(null);

  useEffect(() => {
    const store = getDraftStore();
    let live = true;
    void store.load(userId, woId).then((stored) => {
      if (!live) return;
      const draft = coerceDraft(stored?.data, technicianId);
      ref.current = draft;
      setState({ draft, restored: stored !== null });
    });
    const unbind = store.bindVisibility(visibility);
    return () => {
      live = false;
      unbind();
      // Leaving the screen must not lose the last keystrokes.
      void store.flush().catch(() => {});
    };
  }, [userId, woId, technicianId, visibility]);

  const update = useCallback(
    (patch: Partial<CompletionDraft> | ((d: CompletionDraft) => Partial<CompletionDraft>)) => {
      const prev = ref.current;
      if (!prev) return;
      const next = { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) };
      ref.current = next;
      setState((s) => (s ? { ...s, draft: next } : s));
      getDraftStore().save(userId, woId, next);
    },
    [userId, woId],
  );

  const saveNow = useCallback(async () => {
    try {
      // Save the form as it is now, even if nothing changed since it opened.
      if (ref.current) getDraftStore().save(userId, woId, ref.current);
      await getDraftStore().flush();
      return true;
    } catch {
      return false;
    }
  }, [userId, woId]);

  return { draft: state?.draft ?? null, restored: state?.restored ?? false, update, saveNow };
}
