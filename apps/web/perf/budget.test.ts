import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUDGET, cookieFromSetCookie, pickJobId } from './budget.mjs';

const rc = JSON.parse(readFileSync('lighthouserc.json', 'utf8')).ci;
const a = rc.assert.assertions;

describe('Lighthouse budget (T-PERF-2, NFR-1/NFR-3)', () => {
  it('T-PERF-2: lighthouserc.json asserts exactly the budget, as errors, on the median run', () => {
    expect(a['categories:performance']).toEqual([
      'error',
      { minScore: BUDGET.performance, aggregationMethod: 'median-run' },
    ]);
    expect(a['categories:accessibility']).toEqual([
      'error',
      { minScore: BUDGET.accessibility, aggregationMethod: 'median-run' },
    ]);
    expect(a['first-contentful-paint']).toEqual([
      'error',
      { maxNumericValue: BUDGET.firstContentfulPaintMs, aggregationMethod: 'median-run' },
    ]);
    expect(BUDGET).toEqual({
      performance: 0.85,
      accessibility: 0.95,
      firstContentfulPaintMs: 1500,
    });
  });

  it('T-PERF-2: runs the mobile profile with simulated slow-4G and 4x CPU throttling', () => {
    const s = rc.collect.settings;
    expect(s.formFactor).toBe('mobile');
    expect(s.screenEmulation.mobile).toBe(true);
    expect(s.throttlingMethod).toBe('simulate');
    expect(s.throttling).toMatchObject({ rttMs: 150, cpuSlowdownMultiplier: 4 });
    expect(s.throttling.throughputKbps).toBeLessThanOrEqual(1638.4);
    expect(rc.collect.url).toEqual(['http://localhost:3000/login']);
  });

  it('T-PERF-2: picks the session cookie and a job for the seeded run', () => {
    const jar = ['other=1; Path=/', '__Host-ifx_session=abc.def; Path=/; HttpOnly; Secure'];
    expect(cookieFromSetCookie(jar, '__Host-ifx_session')).toBe('__Host-ifx_session=abc.def');
    expect(
      cookieFromSetCookie(['__Host-ifx_session=; Max-Age=0'], '__Host-ifx_session'),
    ).toBeNull();
    expect(pickJobId({ active: [{ wo_id: 'a' }], offers: [{ wo_id: 'o' }] })).toBe('a');
    expect(pickJobId({ active: [], offers: [{ wo_id: 'o' }] })).toBe('o');
    expect(pickJobId({ active: [], offers: [] })).toBeNull();
  });
});
