'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cx, focusRing } from '@insmartfix/ui-web';
import { isActive, NAV_ITEMS, VOICE_STUB_LABEL } from './nav';

const ITEM =
  'flex min-h-button flex-1 items-center justify-center border-t-[3px] px-1 text-body-strong';

/**
 * Bottom navigation (design §5, FR-9.1). Brand teal marks only the current item; the Voice
 * intake seam is present but disabled (D§14).
 */
export function BottomNav() {
  const pathname = usePathname() ?? '';
  // The job detail owns the bottom edge with its sticky action bar (FR-3.7), so the nav steps aside;
  // the title bar's back link returns to the inbox.
  if (pathname.startsWith('/jobs/')) return null;
  return (
    <nav
      aria-label="Primary"
      className="sticky bottom-0 z-30 border-t border-border bg-surface-2 pb-[env(safe-area-inset-bottom)]"
    >
      <ul className="m-0 flex list-none p-0">
        {NAV_ITEMS.map((item) => {
          const current = isActive(item.href, pathname);
          return (
            <li key={item.href} className="flex flex-1">
              <Link
                href={item.href}
                aria-current={current ? 'page' : undefined}
                className={cx(
                  ITEM,
                  current
                    ? 'border-brand text-brand-text underline decoration-2 underline-offset-8'
                    : 'border-transparent text-secondary no-underline',
                  focusRing,
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
        <li className="flex flex-1">
          <button
            type="button"
            disabled
            data-testid="nav-voice"
            className={cx(ITEM, 'cursor-not-allowed border-transparent bg-transparent text-muted')}
          >
            {VOICE_STUB_LABEL}
            <span className="sr-only"> (not available yet)</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
