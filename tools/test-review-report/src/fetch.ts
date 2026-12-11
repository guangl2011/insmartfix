import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export type Exec = (cmd: string, args: string[]) => string;
const defaultExec: Exec = (cmd, args) =>
  execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 });

interface Artifact {
  id: number;
  name: string;
  expired: boolean;
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, '_');

/**
 * Downloads every unexpired artifact of a workflow run into `<into>/<run>/<artifact name>/`
 * with `gh api` (zips are extracted with `unzip`). Returns the per-artifact directories.
 */
export function fetchRun(repo: string, run: string, into: string, exec: Exec = defaultExec) {
  if (!/^\d+$/.test(run)) throw new Error(`run id must be numeric: ${run}`);
  const raw = exec('gh', [
    'api',
    `repos/${repo}/actions/runs/${run}/artifacts`,
    '--paginate',
    '--jq',
    '.artifacts[]|{id,name,expired}',
  ]);
  const listed = raw
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Artifact);
  const dirs: string[] = [];
  for (const a of listed) {
    if (a.expired) continue;
    const dir = join(into, safe(run), safe(a.name));
    mkdirSync(dir, { recursive: true });
    const zip = join(dir, 'artifact.zip');
    exec('gh', [
      'api',
      `repos/${repo}/actions/artifacts/${a.id}/zip`,
      '--method',
      'GET',
      '--output',
      zip,
    ]);
    exec('unzip', ['-q', '-o', zip, '-d', dir]);
    dirs.push(dir);
  }
  return dirs;
}
