/** A=API, W=web, D=Android, I=iOS, C=packages/core unit tests. */
export type Platform = 'A' | 'W' | 'D' | 'I' | 'C';
export const PLATFORMS: readonly Platform[] = ['A', 'W', 'D', 'I', 'C'];

export interface TestCase {
  id: string;
  title: string;
  /** Normalised requirement IDs (FR-1.4, NFR-6). Decision refs (D11) and clarifications are dropped. */
  reqs: string[];
  platforms: Platform[];
}

const ROW = /^\|\s*(T-[A-Z][A-Z0-9]*-\d+)\s*\|(.*)\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*$/;

function normaliseReqs(cell: string): string[] {
  const out: string[] = [];
  for (const raw of cell.replace(/\([^)]*\)/g, '').split(',')) {
    const t = raw
      .trim()
      .replace(/\*[^*]*\*/g, '')
      .trim();
    if (/^NFR-\d+$/.test(t)) out.push(t);
    else if (/^\d+(\.\d+)?$/.test(t)) out.push(`FR-${t}`);
  }
  return [...new Set(out)];
}

/** Parses the TEST_PLAN §6 tables (ID | Case | FR | Platforms). */
export function parseTestPlan(md: string): TestCase[] {
  const start = md.search(/^## 6\b/m);
  if (start < 0) return [];
  const rest = md.slice(start + 1);
  const end = rest.search(/^## \d/m);
  const body = end < 0 ? rest : rest.slice(0, end);
  const out: TestCase[] = [];
  const seen = new Set<string>();
  for (const line of body.split('\n')) {
    const m = ROW.exec(line);
    if (!m || seen.has(m[1]!)) continue;
    seen.add(m[1]!);
    const cell = m[4]!.replace(/\*[^*]*\*/g, '');
    const platforms: Platform[] = ((cell.match(/\b[AWDI]\b/g) ?? []) as Platform[]).concat(
      /\bcore\b/.test(cell) ? (['C'] as Platform[]) : [],
    ) as Platform[];
    if (!platforms.length) throw new Error(`${m[1]}: cannot read the Platforms cell "${m[4]}"`);
    out.push({
      id: m[1]!,
      title: m[2]!.replace(/\*\*/g, '').trim(),
      reqs: normaliseReqs(m[3]!),
      platforms: [...new Set(platforms)],
    });
  }
  return out;
}
