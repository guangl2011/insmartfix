import { useId, type ReactNode } from 'react';
import { Button } from './Button';
import { cx } from './cx';

export interface StickyActionBarProps {
  /** The current state's one primary label, e.g. "Accept" or "Mark en route". */
  label: string;
  /** The primary is Accept: show "Accepting…" while busy. */
  busy?: boolean;
  busyLabel?: string;
  /** Offline or another action in flight: the bar stays visible but read-only. */
  disabled?: boolean;
  onPrimary?: () => void;
  /** A neutral secondary beside the primary (Decline while the job is an offer). */
  secondary?: ReactNode;
  /** Why the primary is not available right now; tied to the button with `aria-describedby`. */
  hint?: string;
  /** A transient row above the buttons (the Undo notice after a logged step). */
  notice?: ReactNode;
  className?: string;
}

/**
 * Sticky bottom action bar (design §6.3, FR-3.7, T-WO-5): pinned while the packet scrolls, safe-area
 * aware, holding exactly one brand primary for the current state. A primary without a handler
 * renders disabled rather than doing nothing (the lifecycle handlers arrive in M4-T8 and M4-T9).
 */
export function StickyActionBar({
  label,
  busy = false,
  busyLabel,
  disabled = false,
  onPrimary,
  secondary,
  hint,
  notice,
  className,
}: StickyActionBarProps) {
  const hintId = useId();
  return (
    <div
      data-testid="action-bar"
      className={cx(
        'sticky bottom-0 z-30 mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border bg-surface-2 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]',
        className,
      )}
    >
      {notice ? <div className="-mx-4 basis-full">{notice}</div> : null}
      {hint ? (
        <p
          id={hintId}
          data-testid="action-hint"
          className="m-0 basis-full text-body text-secondary"
        >
          {hint}
        </p>
      ) : null}
      {secondary}
      <Button
        aria-describedby={hint ? hintId : undefined}
        variant="primary"
        data-testid="action-primary"
        busy={busy}
        busyLabel={busyLabel}
        disabled={disabled || !onPrimary}
        onClick={onPrimary}
        className="flex-1"
      >
        {label}
      </Button>
    </div>
  );
}
