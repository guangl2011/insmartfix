/**
 * M6-T5 / T-PERF-2: the Lighthouse budget (NFR-1, NFR-3) in one place, plus the helpers the
 * session seeder uses. The same numbers are asserted by lighthouserc*.json; perf/budget.test.ts
 * fails if the two drift apart, so a threshold cannot be loosened in one file only.
 */
export const BUDGET = Object.freeze({
  performance: 0.85,
  accessibility: 0.95,
  firstContentfulPaintMs: 1500,
});

/** Pulls `name=value` for one cookie out of a (possibly folded) Set-Cookie header list. */
export function cookieFromSetCookie(setCookies, name) {
  for (const line of setCookies) {
    const pair = line.split(';', 1)[0].trim();
    if (pair.startsWith(`${name}=`) && pair.length > name.length + 1) return pair;
  }
  return null;
}

/** First job the contractor can open: an active job, else an offer. */
export function pickJobId(schedule) {
  return schedule?.active?.[0]?.wo_id ?? schedule?.offers?.[0]?.wo_id ?? null;
}
