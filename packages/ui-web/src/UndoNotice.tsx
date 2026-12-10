'use client';
import { useEffect, useRef } from 'react';
import { Button } from './Button';
import { cx } from './cx';

export const UNDO_WINDOW_MS = 10_000;

export interface UndoNoticeProps {
  /** e.g. "Marked arrived." */
  message: string;
  onUndo: () => void;
  /** The window ended without an Undo. */
  onExpire: () => void;
  busy?: boolean;
  windowMs?: number;
  className?: string;
}

/**
 * The short Undo affordance after a logged step (design §6.5, FR-6.2): an Undo button for 10 s.
 * Render it inside a persistent live region (the sticky bar has one) so it is announced. It never
 * takes focus and never blocks the primary action. Key it by the event it undoes so each step gets
 * a fresh window.
 */
export function UndoNotice({
  message,
  onUndo,
  onExpire,
  busy = false,
  windowMs = UNDO_WINDOW_MS,
  className,
}: UndoNoticeProps) {
  const expire = useRef(onExpire);
  useEffect(() => {
    expire.current = onExpire;
  }, [onExpire]);
  useEffect(() => {
    const t = setTimeout(() => expire.current(), windowMs);
    return () => clearTimeout(t);
  }, [windowMs]);

  return (
    <div
      data-testid="undo-notice"
      className={cx(
        'mx-4 flex items-center justify-between gap-3 rounded-lg border border-border-strong bg-surface-1 px-4 py-2',
        className,
      )}
    >
      <span className="text-body text-primary">{message}</span>
      <Button variant="secondary" data-testid="undo" busy={busy} onClick={onUndo}>
        Undo
      </Button>
    </div>
  );
}
