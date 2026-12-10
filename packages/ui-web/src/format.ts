/** Small display helpers shared by the detail components. */

const DAY = 24 * 60 * 60 * 1000;

/** "today" / "yesterday" / "5 days ago" / "3 months ago" / "2 years ago" against `now` (ms). */
export function ageLabel(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const days = Math.max(0, Math.floor((now - at) / DAY));
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 60) return `${days} days ago`;
  if (days < 730) return `${Math.round(days / 30)} months ago`;
  return `${Math.round(days / 365)} years ago`;
}

export const percent = (fraction: number) => `${Math.round(fraction * 100)}%`;
