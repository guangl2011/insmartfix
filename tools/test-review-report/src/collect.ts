import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseJestJson, parseJUnit, type Status } from '../../spec-conformance/src/results.ts';
import type { Platform } from './plan.ts';

export interface Result {
  name: string;
  status: Status;
  file: string;
  /** null when the path gives no platform; such results count toward no matrix cell. */
  platform: Platform | null;
}

/** Platform from the result file's path (see README). `android`/`ios` win over generic hints. */
export function platformOf(path: string): Platform | null {
  const p = path.toLowerCase().replace(/\\/g, '/');
  if (/android/.test(p)) return 'D';
  if (/(^|[^a-z])core([^a-z]|$)/.test(p)) return 'C';
  if (/(^|[^a-z])ios([^a-z]|$)/.test(p)) return 'I';
  if (/playwright|(^|[^a-z])web([^a-z]|$)|vitest|(^|[^a-z])e2e([^a-z]|$)/.test(p)) return 'W';
  if (/(^|[^a-z])(api|pytest)([^a-z]|$)/.test(p)) return 'A';
  return null;
}

interface PwSpec {
  title?: string;
  tests?: { results?: { status?: string }[]; status?: string }[];
}
interface PwSuite {
  title?: string;
  specs?: PwSpec[];
  suites?: PwSuite[];
}

/** Playwright `--reporter=json`. Returns null for any other JSON. */
export function parsePlaywrightJson(json: string, file: string) {
  let data: { suites?: unknown } | null;
  try {
    data = JSON.parse(json) as { suites?: unknown } | null;
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.suites) || 'testResults' in data)
    return null;
  const out: { name: string; status: Status; file: string }[] = [];
  const walk = (s: PwSuite, trail: string[]) => {
    const here = s.title ? [...trail, s.title] : trail;
    for (const spec of s.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const last = t.results?.at(-1)?.status ?? t.status;
        const status: Status =
          last === 'passed' || last === 'expected'
            ? 'passed'
            : last === 'skipped'
              ? 'skipped'
              : 'failed';
        out.push({ name: [...here, spec.title ?? ''].join(' ').trim(), status, file });
      }
    }
    for (const c of s.suites ?? []) walk(c, here);
  };
  for (const s of data.suites as PwSuite[]) walk(s, []);
  return out;
}

export function filesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  if (statSync(dir).isFile()) return [dir];
  return readdirSync(dir, { recursive: true })
    .map((f) => join(dir, String(f)))
    .filter((f) => statSync(f).isFile())
    .sort();
}

export interface Collected {
  results: Result[];
  /** Result files that parsed but whose platform could not be told. */
  unattributed: string[];
  /** Directories that were given but missing or empty of result files. */
  empty: string[];
}

export function collect(dirs: string[]): Collected {
  const out: Collected = { results: [], unattributed: [], empty: [] };
  for (const dir of dirs) {
    let found = 0;
    for (const file of filesIn(dir)) {
      const text = readFileSync(file, 'utf8');
      let parsed: { name: string; status: Status; file: string }[] = [];
      try {
        parsed = file.endsWith('.xml')
          ? parseJUnit(text, file)
          : file.endsWith('.json')
            ? (parseJestJson(text, file) ?? parsePlaywrightJson(text, file) ?? [])
            : [];
      } catch {
        // a malformed stray file (e.g. JSON `null`) is skipped, not fatal
      }
      if (!parsed.length) continue;
      found++;
      // Keep the artifact directory's own name in the path; for a single file, its parent's.
      const base = statSync(dir).isFile() ? dirname(dirname(dir)) : dirname(dir);
      const platform = platformOf(relative(base, file));
      if (!platform) out.unattributed.push(file);
      for (const r of parsed) out.results.push({ ...r, platform });
    }
    if (!found) out.empty.push(dir);
  }
  return out;
}
