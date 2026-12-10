/**
 * Cold-start measurement helpers (NFR-1: mobile cold start < 2.5 s on a mid-range Android).
 * Pure functions so they are unit-tested; `coldstart.mjs` drives adb with them.
 */

/** The `TotalTime` (ms) from `adb shell am start -W` output, or null if absent. */
export function parseTotalTime(output) {
  const m = /^\s*TotalTime:\s*(\d+)\s*$/m.exec(output);
  return m ? Number(m[1]) : null;
}

/** Summary of repeated cold starts; the median is what the budget applies to. */
export function summarize(timesMs, budgetMs) {
  const sorted = [...timesMs].sort((a, b) => a - b);
  if (sorted.length === 0) throw new Error('No cold-start samples');
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  return {
    runs: sorted.length,
    minMs: sorted[0],
    medianMs: median,
    maxMs: sorted[sorted.length - 1],
    budgetMs,
    withinBudget: median <= budgetMs,
  };
}
