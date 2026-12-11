// @vitest-environment node
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script, no types
import { collect, render } from './skip-report.mjs';

describe('skip-report', () => {
  const report = {
    suites: [
      {
        title: 'job.spec.ts',
        file: 'job.spec.ts',
        specs: [],
        suites: [
          {
            title: 'Work-order detail',
            file: 'job.spec.ts',
            specs: [
              {
                title: 'T-ACC-1',
                file: 'job.spec.ts',
                tests: [{ projectName: 'pixel7', status: 'skipped' }],
              },
              {
                title: 'T-WO-1',
                file: 'job.spec.ts',
                tests: [{ projectName: 'pixel7', status: 'expected' }],
              },
              {
                title: 'T-WO-5',
                file: 'job.spec.ts',
                tests: [{ projectName: 'pixel7', status: 'flaky' }],
              },
              {
                title: 'T-WO-6',
                file: 'job.spec.ts',
                tests: [{ projectName: 'pixel7', status: 'unexpected' }],
              },
            ],
          },
        ],
      },
    ],
  };

  it('lists every failed, flaky and skipped test with its project', () => {
    const md = render(collect(report));
    expect(md).toContain('passed 1 · failed 1 · flaky 1 · skipped 1 · total 4');
    expect(md).toContain('- [pixel7] Work-order detail › T-ACC-1 (job.spec.ts)');
    expect(md).toContain('#### Failed');
    expect(md).toContain('#### Flaky');
    expect(md).toContain('#### Skipped');
  });

  it('says nothing is wrong when nothing is', () => {
    const md = render([{ title: 'a', file: 'a', project: 'p', status: 'expected' }]);
    expect(md).not.toContain('####');
  });
});
