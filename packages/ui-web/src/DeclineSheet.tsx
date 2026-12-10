'use client';
import { useId, useState } from 'react';
import type { components } from '@insmartfix/contracts';
import { Button } from './Button';
import { cx, focusRing } from './cx';
import { Sheet } from './Sheet';

export type DeclineReason = components['schemas']['DeclineReason'];

export const DECLINE_REASONS: readonly { value: DeclineReason; label: string }[] = [
  { value: 'too_far', label: 'Too far' },
  { value: 'no_capacity', label: 'No capacity' },
  { value: 'wrong_skill', label: 'Wrong skill' },
  { value: 'other', label: 'Other' },
];

export interface DeclineSheetProps {
  open: boolean;
  busy: boolean;
  onDismiss: () => void;
  /** No fields = Skip (declines with no reason, FR-4.2). */
  onDecline: (body: { reason?: DeclineReason; note?: string }) => void;
}

const NOTE_MAX = 500;

/**
 * Decline sheet (design §6.4, FR-4.2, T-DEC-1): optional reason chips and note; **Skip** declines
 * in one tap; dismissible by Close, Escape and the backdrop. A chosen chip is marked by a check and
 * a heavier border, never by color alone.
 */
export function DeclineSheet({ open, busy, onDismiss, onDecline }: DeclineSheetProps) {
  const noteId = useId();
  const [reason, setReason] = useState<DeclineReason | null>(null);
  const [note, setNote] = useState('');
  /** Which button was pressed, so only that one shows the spinner. */
  const [pressed, setPressed] = useState<'skip' | 'decline' | null>(null);
  const dismiss = () => {
    setReason(null);
    setNote('');
    onDismiss();
  };
  return (
    <Sheet open={open} title="Decline offer?" onDismiss={dismiss}>
      <div role="group" aria-labelledby={`${noteId}-reason`} className="flex flex-col gap-2">
        <p id={`${noteId}-reason`} className="m-0 text-body text-secondary">
          Reason (optional)
        </p>
        <div className="flex flex-wrap gap-2">
          {DECLINE_REASONS.map((r) => {
            const selected = reason === r.value;
            return (
              <button
                key={r.value}
                type="button"
                aria-pressed={selected}
                data-testid={`decline-reason-${r.value}`}
                onClick={() => setReason(selected ? null : r.value)}
                className={cx(
                  'min-h-tap rounded-full bg-surface-2 px-4 text-body-strong text-primary',
                  selected ? 'border-2 border-primary bg-surface-1' : 'border border-border-input',
                  focusRing,
                )}
              >
                {selected ? '✓ ' : ''}
                {r.label}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={noteId} className="text-body text-secondary">
          Note (optional)
        </label>
        <input
          id={noteId}
          data-testid="decline-note"
          type="text"
          maxLength={NOTE_MAX}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={cx(
            'min-h-button w-full rounded-lg border border-border-input bg-surface-2 px-4 text-body text-primary',
            focusRing,
          )}
        />
      </div>
      <div className="flex justify-end gap-3">
        <Button
          variant="quiet"
          data-testid="decline-skip"
          aria-label="Skip, decline without a reason"
          busy={busy && pressed === 'skip'}
          disabled={busy}
          onClick={() => {
            setPressed('skip');
            onDecline({});
          }}
        >
          Skip
        </Button>
        <Button
          variant="secondary"
          data-testid="decline-confirm"
          busy={busy && pressed === 'decline'}
          disabled={busy}
          onClick={() => {
            setPressed('decline');
            onDecline({
              ...(reason ? { reason } : {}),
              ...(note.trim() ? { note: note.trim() } : {}),
            });
          }}
        >
          Decline
        </Button>
      </div>
    </Sheet>
  );
}
