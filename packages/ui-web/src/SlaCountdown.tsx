import type { SlaDisplay } from '@insmartfix/core';
import { cx } from './cx';

export interface SlaCountdownProps {
  /** From core's `formatSla` on the server clock; the caller re-renders it as time passes. */
  display: SlaDisplay;
  /**
   * Announce minute changes to screen readers. Only the soonest card should (many polite regions
   * ticking at once is noise); the others stay readable on focus.
   */
  announce?: boolean;
  className?: string;
  'data-testid'?: string;
}

const WEIGHT = {
  regular: 'text-body',
  medium: 'text-body-strong',
  bold: 'text-body-strong font-extrabold',
} as const;

/**
 * SLA countdown (design §7.5, FR-2.4). Urgency is label, weight and glyph only, never color (red is
 * risk, not time). The visible text is hidden from assistive tech in favor of the spoken label;
 * minute changes are announced politely, the per-second final minute is not (T-A11Y-2).
 */
export function SlaCountdown({ display, announce = true, className, ...rest }: SlaCountdownProps) {
  return (
    <span
      data-testid={rest['data-testid']}
      data-state={display.state}
      aria-live={announce && display.state !== 'urgent' ? 'polite' : 'off'}
      // The text changes every second; the first paint can differ from the server render.
      suppressHydrationWarning
      className={cx(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap',
        display.muted ? 'text-secondary' : 'text-primary',
        className,
      )}
    >
      <span aria-hidden="true" className="inline-flex items-center gap-1">
        {display.glyph ? (
          <span className={display.pulse ? 'motion-safe:animate-pulse' : undefined}>
            {display.glyph}
          </span>
        ) : null}
        <span className={WEIGHT[display.weight]} suppressHydrationWarning>
          {display.label}
        </span>
      </span>
      <span className="sr-only">{display.accessibleLabel}</span>
    </span>
  );
}
