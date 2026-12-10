#!/usr/bin/env node
/**
 * Release-build cold start on a running Android emulator (NFR-1, M6-T6, proposed T-PERF-3).
 * Usage: node apps/mobile/perf/coldstart.mjs [--runs 5] [--budget 2500] [--out coldstart.json]
 * Force-stops the app, drops the page cache hint, launches with `am start -W` and reads TotalTime.
 * Exits 1 when the median exceeds the budget, or when no sample could be taken.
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

const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8' });
const samples = [];
for (let i = 0; i < runs; i += 1) {
  adb('shell', 'am', 'force-stop', PKG);
  adb('shell', 'am', 'kill', PKG);
  const res = adb(
    'shell',
    'am',
    'start',
    '-W',
    '-S',
    '-a',
    'android.intent.action.MAIN',
    '-c',
    'android.intent.category.LAUNCHER',
    PKG,
  );
  const t = parseTotalTime(res);
  if (t === null) console.error(`Run ${i + 1}: no TotalTime in output:\n${res}`);
  else samples.push(t);
  console.log(`cold start ${i + 1}/${runs}: ${t ?? 'n/a'} ms`);
}
if (samples.length === 0) {
  console.error('No cold-start samples were taken');
  process.exit(1);
}
const summary = summarize(samples, budget);
writeFileSync(out, JSON.stringify({ ...summary, samples }, null, 2));
console.log(JSON.stringify(summary));
process.exit(summary.withinBudget ? 0 : 1);
