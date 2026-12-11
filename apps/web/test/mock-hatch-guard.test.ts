// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * M2 (security gate): INSMARTFIX_ALLOW_MOCK_IN_PRODUCTION is the Playwright webServer's opt-in
 * only. It must never be assigned in compose/infra, the web Dockerfile or a deploy workflow, where
 * it would let a deployed server run the contract mock (which accepts any password).
 */
const ROOT = resolve(__dirname, '../../..');
const NAME = 'INSMARTFIX_ALLOW_MOCK_IN_PRODUCTION';
// KEY=..., KEY: ..., and Dockerfile `ENV KEY value` / `ARG KEY`
const ASSIGNS = new RegExp(`(${NAME}\\s*[:=])|((ENV|ARG)\\s+${NAME})`);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe('T-AUTH-4: the mock-in-production hatch is never configured for a deployment', () => {
  const targets = [
    ...files(join(ROOT, 'infra')),
    join(ROOT, 'apps/web/Dockerfile'),
    join(ROOT, '.github/workflows/deploy.yml'),
  ];

  it('scans real files', () => {
    expect(targets.length).toBeGreaterThan(3);
  });

  it.each(targets.map((p) => [p.slice(ROOT.length + 1), p]))(
    '%s does not set it',
    (_name, path) => {
      expect(ASSIGNS.test(readFileSync(path as string, 'utf8'))).toBe(false);
    },
  );

  it('only the Playwright webServer sets it', () => {
    const cfg = readFileSync(join(ROOT, 'apps/web/playwright.config.ts'), 'utf8');
    expect(cfg).toContain(NAME);
  });
});

/**
 * The Host-origin opt-out lets the BFF trust the request Host for its CSRF check, which is right
 * on a local stack and wrong in a deployment. It may appear only in the local compose stack and
 * the Playwright config, never in the Dockerfile, the env template or any deploy workflow.
 */
describe('T-AUTH-4: the Host-origin opt-out stays out of deploy files', () => {
  const HATCH = 'INSMARTFIX_ALLOW_HOST_ORIGIN';
  const assigns = new RegExp(`(${HATCH}\\s*[:=])|((ENV|ARG)\\s+${HATCH})`);
  const local = new Set(['infra/docker-compose.yml', 'apps/web/playwright.config.ts']);
  const targets = [
    ...files(join(ROOT, 'infra')),
    join(ROOT, 'apps/web/Dockerfile'),
    ...files(join(ROOT, '.github/workflows')),
  ].map((p) => [p.slice(ROOT.length + 1), p] as const);

  it.each(targets.filter(([name]) => !local.has(name)))('%s does not set it', (_name, path) => {
    expect(assigns.test(readFileSync(path, 'utf8'))).toBe(false);
  });

  it('is set by the local compose stack and the Playwright config', () => {
    for (const name of local) {
      expect(assigns.test(readFileSync(join(ROOT, name), 'utf8'))).toBe(true);
    }
  });

  it('compose sets it to a literal 1, not a pass-through from the environment', () => {
    const compose = readFileSync(join(ROOT, 'infra/docker-compose.yml'), 'utf8');
    expect(compose).toMatch(new RegExp(`${HATCH}:\\s*'1'`));
  });
});
