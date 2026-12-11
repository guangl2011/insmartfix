/** M6-T6 / proposed T-PERF-3: the cold-start budget logic (NFR-1: median < 2.5 s). */
import { parseTotalTime, summarize } from '../../perf/coldstart-stats.mjs';

const AM_OUTPUT = `Stopping: ai.insmart.fix
Starting: Intent { act=android.intent.action.MAIN cat=[android.intent.category.LAUNCHER] pkg=ai.insmart.fix }
Status: ok
LaunchState: COLD
Activity: ai.insmart.fix/.MainActivity
TotalTime: 1840
WaitTime: 1853
Complete`;

describe('cold start budget (T-PERF-3)', () => {
  it('reads TotalTime from am start -W output', () => {
    expect(parseTotalTime(AM_OUTPUT)).toBe(1840);
    expect(parseTotalTime('Status: error')).toBeNull();
  });

  it('rejects launches that are not a successful COLD start', () => {
    expect(parseTotalTime(AM_OUTPUT.replace('COLD', 'WARM'))).toBeNull();
    expect(parseTotalTime(AM_OUTPUT.replace('Status: ok', 'Status: timeout'))).toBeNull();
  });

  it('treats the budget as strict: a median of exactly 2500 ms fails', () => {
    expect(summarize([2500, 2500, 2500], 2500).withinBudget).toBe(false);
    expect(summarize([2499, 2499, 2499], 2500).withinBudget).toBe(true);
  });

  it('passes when the median is within the 2.5 s budget', () => {
    expect(summarize([2100, 2300, 2450, 2200, 2250], 2500)).toMatchObject({
      medianMs: 2250,
      withinBudget: true,
    });
  });

  it('fails when the median exceeds the budget even if one run is fast', () => {
    const s = summarize([900, 2900, 3100, 2800, 3000], 2500);
    expect(s.medianMs).toBe(2900);
    expect(s.withinBudget).toBe(false);
  });

  it('one slow outlier does not fail a healthy run (median, not max)', () => {
    expect(summarize([1800, 1900, 5000, 1850, 1950], 2500).withinBudget).toBe(true);
  });

  it('averages the two middle samples for an even count and refuses an empty run', () => {
    expect(summarize([1000, 2000], 2500).medianMs).toBe(1500);
    expect(() => summarize([], 2500)).toThrow('No cold-start samples');
  });
});
