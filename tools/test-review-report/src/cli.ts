import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findReqIds } from '../../spec-conformance/src/ids.ts';
import { collect } from './collect.ts';
import { parseDefects } from './defects.ts';
import { fetchRun } from './fetch.ts';
import { buildRows, coverage, totals } from './matrix.ts';
import { parseTestPlan } from './plan.ts';
import { renderReport } from './render.ts';

export interface Options {
  root: string;
  spec: string;
  testPlan: string;
  resultsDirs: string[];
  defectsFile?: string;
}

export function generate(o: Options): string {
  const spec = readFileSync(resolve(o.root, o.spec), 'utf8');
  const cases = parseTestPlan(readFileSync(resolve(o.root, o.testPlan), 'utf8'));
  if (!cases.length) throw new Error('no T-cases parsed from the TEST_PLAN §6 tables');
  const collected = collect(o.resultsDirs.map((d) => resolve(o.root, d)));
  const rows = buildRows(cases, collected.results);
  const specIds = new Set(findReqIds(spec));
  const unknownReqs = [...new Set(cases.flatMap((c) => c.reqs))].filter((q) => !specIds.has(q));
  return renderReport({
    rows,
    totals: totals(rows),
    coverage: coverage(spec, rows),
    collected,
    defects: o.defectsFile
      ? parseDefects(readFileSync(resolve(o.root, o.defectsFile), 'utf8'))
      : null,
    sources: o.resultsDirs,
    unknownReqs,
  });
}

const FLAGS = new Set([
  '--root',
  '--spec',
  '--test-plan',
  '--results',
  '--defects',
  '--fetch-run',
  '--repo',
  '--out',
  '--download-dir',
]);

function checkArgs(argv: string[]) {
  for (let i = 0; i < argv.length; i += 2) {
    if (!FLAGS.has(argv[i]!)) throw new Error(`unknown argument: ${argv[i]}`);
    if (argv[i + 1] === undefined || argv[i + 1]!.startsWith('--'))
      throw new Error(`${argv[i]} needs a value`);
  }
}

function all(argv: string[], flag: string): string[] {
  return argv.flatMap((a, i) => (argv[i - 1] === flag && a ? [a] : []));
}

/** CLI entry: returns the exit code (2 on bad input; the report itself never gates). */
export function main(argv: string[], env: Record<string, string | undefined>): number {
  const get = (flag: string) => all(argv, flag)[0];
  try {
    checkArgs(argv);
    const dirs = all(argv, '--results');
    const repo = get('--repo') ?? env.GITHUB_REPOSITORY;
    const runs = all(argv, '--fetch-run');
    if (runs.length) {
      if (!repo) throw new Error('--fetch-run needs --repo or GITHUB_REPOSITORY');
      const into = get('--download-dir') ?? mkdtempSync(join(tmpdir(), 'review-report-'));
      for (const run of runs) dirs.push(...fetchRun(repo, run, into));
    }
    const md = generate({
      root: get('--root') ?? process.cwd(),
      spec: get('--spec') ?? 'docs/specs/INSMARTFIX_V1_SPEC.md',
      testPlan: get('--test-plan') ?? 'docs/testing/TEST_PLAN.md',
      resultsDirs: dirs,
      defectsFile: get('--defects'),
    });
    const out = get('--out');
    if (out) writeFileSync(out, md);
    else process.stdout.write(md);
    return 0;
  } catch (e) {
    process.stderr.write(`test-review-report: ${(e as Error).message}\n`);
    return 2;
  }
}
