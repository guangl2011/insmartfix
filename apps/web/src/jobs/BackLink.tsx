import Link from 'next/link';

export interface BackLinkProps {
  /** Close an in-place job (the offline read) instead of navigating. */
  onBack?: () => void;
}

/** The title bar's back control on the job detail: a >= 44 px target (the bottom nav steps aside). */
export function BackLink({ onBack }: BackLinkProps) {
  const className =
    'inline-flex min-h-tap min-w-tap items-center rounded-sm text-body-strong text-primary no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
  if (onBack)
    return (
      <button
        type="button"
        aria-label="Back to inbox"
        data-testid="detail-back"
        // The in-place read replaced the inbox, so focus moves to its first control (WCAG 2.4.3).
        autoFocus
        onClick={onBack}
        className={`${className} bg-transparent p-0`}
      >
        ‹ Inbox
      </button>
    );
  return (
    <Link href="/inbox" aria-label="Back to inbox" data-testid="detail-back" className={className}>
      ‹ Inbox
    </Link>
  );
}
