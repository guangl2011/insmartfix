import { findReqIds, idPattern } from '../../spec-conformance/src/ids.ts';
import type { Result } from './collect.ts';
import { PLATFORMS, type Platform, type TestCase } from './plan.ts';

export type Cell = 'passed' | 'failed' | 'skipped' | 'not run' | 'n/a';

export interface Row {
  test: TestCase;
  cells: Record<Platform, Cell>;
  /** Result names matched on a platform the case does not list (reported, never counted). */
  stray: number;
}

export function buildRows(cases: TestCase[], results: Result[]): Row[] {
  return cases.map((test) => {
    const re = idPattern(test.id);
    const hits = results.filter((r) => re.test(r.name));
    const cells = {} as Record<Platform, Cell>;
    let stray = 0;
    for (const p of PLATFORMS) {
      const on = hits.filter((h) => h.platform === p);
      if (!test.platforms.includes(p)) {
        cells[p] = 'n/a';
        stray += on.length;
        continue;
      }
      cells[p] = on.some((h) => h.status === 'failed')
        ? 'failed'
        : on.some((h) => h.status === 'passed')
          ? 'passed'
          : on.length
            ? 'skipped'
            : 'not run';
    }
    return { test, cells, stray };
  });
}

/** Applicable cells of a row. */
export const applicable = (row: Row): Cell[] => row.test.platforms.map((p) => row.cells[p]);

export interface Totals {
  cells: number;
  passed: number;
  failed: number;
  skipped: number;
  notRun: number;
}

export function totals(rows: Row[]): Totals {
  const t: Totals = { cells: 0, passed: 0, failed: 0, skipped: 0, notRun: 0 };
  for (const c of rows.flatMap(applicable)) {
    t.cells++;
    if (c === 'passed') t.passed++;
    else if (c === 'failed') t.failed++;
    else if (c === 'skipped') t.skipped++;
    else t.notRun++;
  }
  return t;
}

export interface Coverage {
  req: string;
  tests: string[];
  cells: number;
  passed: number;
  failed: number;
  notRun: number;
  status: 'covered' | 'partial' | 'failing' | 'no test' | 'not run';
}

/** Every leaf requirement in the spec -> the T-IDs that claim it and how they did. */
export function coverage(spec: string, rows: Row[]): Coverage[] {
  const all = findReqIds(spec);
  // FR-1 style headings are groups when FR-1.x children exist.
  const leaves = all.filter((id) => !all.some((o) => o.startsWith(`${id}.`)));
  return leaves
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((req) => {
      const mine = rows.filter((r) => r.test.reqs.includes(req));
      const t = totals(mine);
      const status: Coverage['status'] = !mine.length
        ? 'no test'
        : t.failed
          ? 'failing'
          : t.cells > 0 && t.passed === t.cells
            ? 'covered'
            : t.passed
              ? 'partial'
              : 'not run';
      return {
        req,
        tests: mine.map((r) => r.test.id),
        cells: t.cells,
        passed: t.passed,
        failed: t.failed,
        notRun: t.notRun,
        status,
      };
    });
}
