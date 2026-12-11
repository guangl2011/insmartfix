'use client';
import { useEffect, useId, useRef, type ReactNode } from 'react';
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
  /** `neutral` renders the action as an outlined secondary, for screens with no brand action (Sign out, design §7.1). */
  tone?: 'brand' | 'neutral';
  /** A neutral secondary beside the primary (Decline while the job is an offer). */
  secondary?: ReactNode;
  /** Why the primary is not available right now; tied to the button with `aria-describedby`. */
  hint?: string;
  /** A transient row above the buttons (the Undo notice after a logged step). */
  notice?: ReactNode;
  /** Reports the bar's rendered height so a toast can sit above it. */
  onHeight?: (px: number) => void;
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
  tone = 'brand',
  secondary,
  hint,
  notice,
  onHeight,
  className,
}: StickyActionBarProps) {
  const hintId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const report = useRef(onHeight);
  useEffect(() => {
    report.current = onHeight;
  }, [onHeight]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => report.current?.(el.getBoundingClientRect().height));
    ro.observe(el);
    report.current?.(el.getBoundingClientRect().height);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      data-testid="action-bar"
      className={cx(
        'sticky bottom-0 z-30 mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border bg-surface-2 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]',
        className,
      )}
    >
      {/* One persistent live region, so the confirm prompt and the Undo notice are announced when
          their text appears (a region inserted together with its text is often skipped). */}
      <div role="status" aria-live="polite" className="-mx-4 basis-full empty:hidden">
        {notice}
        {hint ? (
          <p id={hintId} data-testid="action-hint" className="m-0 px-4 text-body text-secondary">
            {hint}
          </p>
        ) : null}
      </div>
      {secondary}
      <Button
        aria-describedby={hint ? hintId : undefined}
        variant={tone === 'neutral' ? 'secondary' : 'primary'}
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
