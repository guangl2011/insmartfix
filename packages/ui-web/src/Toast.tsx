'use client';
import { useEffect, useRef } from 'react';
import { cx } from './cx';

export const TOAST_MS = 4000;

export interface ToastProps {
  /** Null hides the toast. A new message restarts the timer. */
  message: string | null;
  onHide: () => void;
  durationMs?: number;
  /** Distance from the viewport bottom, e.g. above a sticky action bar of measured height. */
  bottomOffsetPx?: number;
  className?: string;
}

/**
 * Non-alarming transient notice (design §6.2 stale-offer toast). Neutral inverse surface,
 * announced politely, hidden automatically; it never takes focus or blocks input (design §8).
 * The live region is always mounted so screen readers pick up the first message too.
 */
export function Toast({
  message,
  onHide,
  durationMs = TOAST_MS,
  bottomOffsetPx,
  className,
}: ToastProps) {
  // Latest handler without restarting the timer when the parent re-renders with an inline fn.
  const hide = useRef(onHide);
  useEffect(() => {
    hide.current = onHide;
  }, [onHide]);

  useEffect(() => {
    if (message === null) return;
    const t = setTimeout(() => hide.current(), durationMs);
    return () => clearTimeout(t);
  }, [message, durationMs]);

  return (
    <div
      role="status"
      aria-live="polite"
      style={bottomOffsetPx === undefined ? undefined : { bottom: bottomOffsetPx }}
      className={cx(
        'pointer-events-none fixed inset-x-4 z-[60] flex justify-center',
        bottomOffsetPx === undefined && 'bottom-24',
        className,
      )}
    >
      {message !== null ? (
        <p
          data-testid="toast"
          className="m-0 max-w-content rounded-lg bg-text-primary px-4 py-3 text-body text-surface-2 shadow-lg"
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
