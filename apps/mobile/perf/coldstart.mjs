#!/usr/bin/env node
/**
 * Release-build cold start on a running Android emulator (NFR-1, M6-T6, T-PERF-3).
 * Usage: node apps/mobile/perf/coldstart.mjs [--runs 5] [--budget 2500] [--out coldstart.json]
 * Force-stops the app, launches with `am start -W` and reads TotalTime.
 * Exits 1 when the median is not under the budget, or when any run is invalid or no sample could be taken.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { parseTotalTime, summarize } from './coldstart-stats.mjs';

const PKG = 'ai.insmart.fix';
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const runs = Number(arg('runs', '5'));
const budget = Number(arg('budget', '2500'));
const out = arg('out', 'coldstart-android.json');
if (!Number.isInteger(runs) || runs < 1 || !Number.isFinite(budget) || budget <= 0) {
  console.error('--runs must be a positive integer and --budget a positive number (ms)');
  process.exit(2);
}

const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8' });
// Launch the launcher activity by its explicit component: an implicit `-a MAIN -c LAUNCHER <pkg>`
// intent is not resolved for `am start` (the filter has no DEFAULT category), which made every run
// "Activity not started, unable to resolve Intent". Right after `adb install` the package manager can
// also still be settling, so wait for the component.
const launcher = () =>
  adb(
    'shell',
    'cmd',
    'package',
    'resolve-activity',
    '--brief',
    '-c',
    'android.intent.category.LAUNCHER',
    PKG,
  )
    .trim()
    .split('\n')
    .find((l) => l.startsWith(`${PKG}/`));
let component = launcher();
for (let waited = 0; !component; waited += 1) {
  if (waited >= 60) {
    console.error(`${PKG} has no launcher activity after 60 s (not installed?)`);
    process.exit(1);
  }
  execFileSync('sleep', ['1']);
  component = launcher();
}
const samples = [];
for (let i = 0; i < runs; i += 1) {
  adb('shell', 'am', 'force-stop', PKG);
  const res = adb('shell', 'am', 'start', '-W', '-S', '-n', component);
  const t = parseTotalTime(res);
  if (t === null) console.error(`Run ${i + 1}: no TotalTime in output:\n${res}`);
  else samples.push(t);
  console.log(`cold start ${i + 1}/${runs}: ${t ?? 'n/a'} ms`);
}
if (samples.length < runs) {
  console.error(`${runs - samples.length} of ${runs} runs were not valid cold starts`);
  process.exit(1);
}
const summary = summarize(samples, budget);
writeFileSync(out, JSON.stringify({ ...summary, samples }, null, 2));
console.log(JSON.stringify(summary));
process.exit(summary.withinBudget ? 0 : 1);
