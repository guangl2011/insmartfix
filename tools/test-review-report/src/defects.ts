export type Severity = 'P0' | 'P1' | 'P2' | 'P3' | 'unlabeled';

export interface Defect {
  number: number;
  title: string;
  url: string;
  severity: Severity;
}

interface Issue {
  number?: number;
  title?: string;
  html_url?: string;
  labels?: (string | { name?: string })[];
  pull_request?: unknown;
  state?: string;
}

export const SEVERITIES: Severity[] = ['P0', 'P1', 'P2', 'P3', 'unlabeled'];

/** Open `bug` issues from `gh api .../issues` JSON (a list, or pages concatenated as lists). */
export function parseDefects(json: string): Defect[] {
  // `gh api --paginate` prints one array per page back to back (`[..][..]`); `--slurp` wraps them.
  const pages = json.trim().replace(/\]\s*\[/g, '],[');
  const data: unknown = JSON.parse(
    pages.startsWith('[') && pages.includes('],[') ? `[${pages}]` : pages,
  );
  const issues = (Array.isArray(data) ? data.flat() : []) as Issue[];
  const out: Defect[] = [];
  for (const i of issues) {
    if (i.pull_request || (i.state && i.state !== 'open') || !i.number) continue;
    const labels = (i.labels ?? []).map((l) => (typeof l === 'string' ? l : (l.name ?? '')));
    if (!labels.includes('bug')) continue;
    const severity = (SEVERITIES.find((s) => labels.some((l) => l.toUpperCase() === s)) ??
      'unlabeled') as Severity;
    out.push({ number: i.number, title: i.title ?? '', url: i.html_url ?? '', severity });
  }
  return out.sort(
    (a, b) =>
      SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.number - b.number,
  );
}
