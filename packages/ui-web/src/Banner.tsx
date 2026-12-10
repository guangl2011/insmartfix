import { cx } from './cx';

export interface BannerProps {
  /**
   * e.g. "You're offline — showing your last update" (FR-2.7). `null` shows nothing but keeps the
   * live region mounted, so the next message is announced (a region inserted together with its
   * text is often silent in screen readers).
   */
  message: string | null;
  className?: string;
  'data-testid'?: string;
}

/** Thin persistent banner (offline, queued). Neutral tones only; announced politely. */
export function Banner({ message, className, ...rest }: BannerProps) {
  return (
    <div role="status" aria-live="polite" data-testid={rest['data-testid']}>
      {message !== null ? (
        <p
          className={cx(
            'm-0 border-b border-border-strong bg-surface-1 px-4 py-2.5 text-body text-primary',
            className,
          )}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
