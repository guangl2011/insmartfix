/** Primary navigation (FR-9.1, design §5): Inbox and Account, plus the disabled Voice seam. */
export const NAV_ITEMS = [
  { href: '/inbox', label: 'Inbox' },
  { href: '/account', label: 'Account' },
] as const;

export const VOICE_STUB_LABEL = 'Voice intake';

/** Inbox owns the job detail pages too, so it stays active on /jobs/[id]. */
export function isActive(href: string, pathname: string): boolean {
  if (href === '/inbox') return pathname === '/inbox' || pathname.startsWith('/jobs/');
  return pathname === href || pathname.startsWith(`${href}/`);
}
