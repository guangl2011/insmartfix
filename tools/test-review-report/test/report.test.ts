import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collect, parsePlaywrightJson, platformOf } from '../src/collect.ts';
import { generate, main } from '../src/cli.ts';
import { parseDefects } from '../src/defects.ts';
import { fetchRun } from '../src/fetch.ts';
import { buildRows, coverage, totals } from '../src/matrix.ts';
import { parseTestPlan } from '../src/plan.ts';

const FX = join(import.meta.dirname, 'fixtures');
const REPO = join(FX, 'repo');
const RES = join(FX, 'results');
const plan = () => parseTestPlan(readFileSync(join(REPO, 'docs/testing/TEST_PLAN.md'), 'utf8'));
const dirs = [
  'test-results-api',
  'playwright-nightly-chromium',
  'maestro-android',
  'maestro-ios',
  'mystery',
].map((d) => join(RES, d));
const rowsFor = (d: string[]) => buildRows(plan(), collect(d).results);
const cell = (rows: ReturnType<typeof rowsFor>, id: string) =>
  rows.find((r) => r.test.id === id)!.cells;

describe('TEST_PLAN §6 parsing', () => {
  it('reads IDs, FRs and platforms, stops at the next section', () => {
    const cases = plan();
    expect(cases.map((c) => c.id)).toEqual([
      'T-AUTH-1',
      'T-AUTH-6',
      'T-AUTH-13',
      'T-AUTH-15',
      'T-COMP-3',
      'T-GHOST-1',
    ]);
    expect(cases[0]).toMatchObject({ reqs: ['FR-1.1'], platforms: ['A', 'W', 'D', 'I'] });
    expect(cases[1]!.title).toBe('Identity-gate matrix');
    expect(cases[2]!.reqs).toEqual(['FR-8.1']); // D11 dropped
    expect(cases[3]!.reqs).toEqual(['FR-1.4']); // (C-1) dropped
    expect(cases[4]!.reqs).toEqual(['FR-7.2', 'NFR-6']);
  });
});

describe('result collection', () => {
  it('attributes platforms from paths', () => {
    expect(platformOf('maestro-android/x.xml')).toBe('D');
    expect(platformOf('maestro-ios/x.xml')).toBe('I');
    expect(platformOf('playwright-nightly-chromium/r.json')).toBe('W');
    expect(platformOf('test-results-api/j.xml')).toBe('A');
    expect(platformOf('mystery/j.xml')).toBeNull();
    expect(platformOf('radios/j.xml')).toBeNull();
  });
  it('parses Playwright JSON incl. nested suites and retries, rejects other JSON', () => {
    const r = parsePlaywrightJson(
      readFileSync(join(RES, 'playwright-nightly-chromium/report.json'), 'utf8'),
      'f',
    )!;
    expect(r.map((x) => x.status)).toEqual(['passed', 'passed', 'skipped', 'passed']);
    expect(parsePlaywrightJson('{"testResults":[]}', 'f')).toBeNull();
    expect(parsePlaywrightJson('nope', 'f')).toBeNull();
  });
  it('flags unattributed and empty inputs', () => {
    const c = collect([join(RES, 'mystery'), join(RES, 'does-not-exist')]);
    expect(c.unattributed).toHaveLength(1);
    expect(c.empty).toEqual([join(RES, 'does-not-exist')]);
  });
});

describe('matrix', () => {
  const rows = rowsFor(dirs);
  it('computes each platform cell; failure beats pass; unattributed counts nowhere', () => {
    expect(cell(rows, 'T-AUTH-1')).toEqual({ A: 'passed', W: 'passed', D: 'passed', I: 'failed' });
    expect(cell(rows, 'T-AUTH-6').A).toBe('failed');
    expect(cell(rows, 'T-AUTH-13')).toMatchObject({ A: 'not run', W: 'skipped' });
    expect(cell(rows, 'T-AUTH-15').A).toBe('skipped');
    expect(cell(rows, 'T-COMP-3')).toEqual({ A: 'n/a', W: 'passed', D: 'passed', I: 'not run' });
  });
  it('never invents a result: no results means every applicable cell is not run', () => {
    const t = totals(rowsFor([]));
    expect(t).toMatchObject({ passed: 0, failed: 0, skipped: 0, notRun: t.cells });
  });
  it('counts results on unlisted platforms as stray, not as cells', () => {
    const r = rowsFor(dirs).find((x) => x.test.id === 'T-AUTH-6')!;
    expect(r.cells.W).toBe('n/a');
    expect(r.stray).toBe(1);
  });
  it('coverage lists every leaf spec requirement and flags untested ones', () => {
    const spec = readFileSync(join(REPO, 'docs/specs/SPEC.md'), 'utf8');
    const cov = Object.fromEntries(coverage(spec, rows).map((c) => [c.req, c.status]));
    expect(cov).toEqual({
      'FR-1.1': 'failing',
      'FR-1.4': 'failing',
      'FR-7.2': 'partial',
      'FR-7.9': 'no test',
      'NFR-6': 'partial',
    });
  });
});

describe('defects', () => {
  it('keeps open bug issues, drops PRs, orders by severity, flags unlabeled', () => {
    const d = parseDefects(readFileSync(join(FX, 'issues.json'), 'utf8'));
    expect(d.map((x) => [x.number, x.severity])).toEqual([
      [12, 'P1'],
      [3, 'P3'],
      [15, 'unlabeled'],
    ]);
  });
});

const opts = { root: REPO, spec: 'docs/specs/SPEC.md', testPlan: 'docs/testing/TEST_PLAN.md' };

describe('report', () => {
  it('with no results shows not run everywhere and says defects were not collected', () => {
    const md = generate({ ...opts, resultsDirs: [] });
    expect(md).not.toMatch(/\| pass \|/);
    expect(md).toContain('**not run**');
    expect(md).toContain('none given: every cell below is "not run"');
    expect(md).toContain('This is not a statement that there are none.');
    expect(md).toContain('| **All** | 12 | 0 | 0 | 0 | 12 | 0.0% |');
  });
  it('renders the sample set with failures, gaps, warnings and defects', () => {
    const md = generate({ ...opts, resultsDirs: dirs, defectsFile: join(FX, 'issues.json') });
    expect(md).toContain('| FR-1.4 | T-AUTH-6 | Identity-gate matrix | **FAIL** | — | — | — |');
    expect(md).toContain('- T-AUTH-1 on I: failed');
    expect(md).toContain('- T-AUTH-13 on W: skipped');
    expect(md).toContain('platform unknown for');
    expect(md).toContain('| FR-7.9 | **no test** |');
    expect(md).toContain('TEST_PLAN cites requirements not in the spec: FR-8.1, FR-99.9.');
    expect(md).toContain('| P1 | 1 |');
    expect(md).toContain('P1 [#12](https://example.test/12)');
  });
});

describe('fetchRun', () => {
  it('lists with gh api, skips expired, downloads and unzips each artifact', () => {
    const calls: string[][] = [];
    const exec = (cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      return args[1]?.endsWith('/artifacts')
        ? '{"id":7,"name":"maestro-ios","expired":false}\n{"id":8,"name":"old","expired":true}\n'
        : '';
    };
    const into = mkdtempSync(join(tmpdir(), 'rr-test-'));
    const out = fetchRun('o/r', '123', into, exec);
    expect(out).toEqual([join(into, '123', 'maestro-ios')]);
    expect(calls.map((c) => c.slice(0, 2).join(' '))).toEqual(['gh api', 'gh api', 'unzip -q']);
    expect(calls[1]!.join(' ')).toContain('repos/o/r/actions/artifacts/7/zip');
    expect(() => fetchRun('o/r', '1;rm', into, exec)).toThrow(/numeric/);
  });
});

describe('cli', () => {
  it('writes --out, exits 2 on bad input', () => {
    const out = join(mkdtempSync(join(tmpdir(), 'rr-cli-')), 'r.md');
    const base = [
      '--root',
      REPO,
      '--spec',
      'docs/specs/SPEC.md',
      '--test-plan',
      'docs/testing/TEST_PLAN.md',
    ];
    expect(main([...base, '--results', dirs[0]!, '--out', out], {})).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain('## Traceability');
    expect(main(['--root', REPO, '--spec', 'missing.md'], {})).toBe(2);
    expect(main(['--fetch-run', '5'], {})).toBe(2);
  });
});
