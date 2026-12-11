#!/usr/bin/env node
/**
 * Summarizes Playwright JSON reports as Markdown: counts per status, then every failed, flaky and
 * skipped test by title and project. A skipped test is a coverage gap, so the nightly prints them
 * instead of letting a green run hide them (M6-T8). Always exits 0; the run's own status gates.
 *
 *   node skip-report.mjs <results.json>... >> "$GITHUB_STEP_SUMMARY"
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Walks a Playwright JSON report and returns one row per test (title path, project, status). */
export function collect(report) {
  const rows = [];
  const walk = (suite, path) => {
    // Playwright gives describe suites a `file` too; only the file-level suite repeats it as title.
    const here = suite.title && suite.title !== suite.file ? [...path, suite.title] : path;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        rows.push({
          title: [...here, spec.title].join(' › '),
          file: spec.file,
          project: t.projectName,
          status: t.status, // expected | unexpected | flaky | skipped
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child, here);
  };
  for (const s of report.suites ?? []) walk(s, []);
  return rows;
}

export function render(rows) {
  const n = (s) => rows.filter((r) => r.status === s).length;
  const lines = [
    '### Playwright results',
    '',
    `passed ${n('expected')} · failed ${n('unexpected')} · flaky ${n('flaky')} · skipped ${n('skipped')} · total ${rows.length}`,
    '',
  ];
  for (const [status, label] of [
    ['unexpected', 'Failed'],
    ['flaky', 'Flaky (passed on retry)'],
    ['skipped', 'Skipped (coverage gap)'],
  ]) {
    const list = rows.filter((r) => r.status === status);
    if (!list.length) continue;
    lines.push(`#### ${label}`, '');
    for (const r of list) lines.push(`- [${r.project}] ${r.title} (${r.file})`);
    lines.push('');
  }
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const missing = [];
  const rows = process.argv.slice(2).flatMap((f) => {
    try {
      return collect(JSON.parse(readFileSync(f, 'utf8')));
    } catch (e) {
      missing.push(`${f}: ${e.message}`);
      return [];
    }
  });
  console.log(render(rows));
  // A phase that crashed before writing its report must not read as a clean run.
  if (missing.length)
    console.log(
      ['#### Missing reports (phase did not finish)', '', ...missing.map((m) => `- ${m}`), ''].join(
        '\n',
      ),
    );
}
