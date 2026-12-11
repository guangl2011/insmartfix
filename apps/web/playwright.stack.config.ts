import { devices, type Project } from '@playwright/test';
import base from './playwright.config';

/**
 * Web E2E against a running stack: the compose stack (nightly, PR smoke) or a ring (staging,
 * canary, production smoke). Extends playwright.config.ts; M6-T8, NFR-8.
 *
 * - E2E_BASE_URL is required: the stack is never started for you. An https URL is the norm
 *   (the local one is the self-signed TLS front in e2e-stack/tls-proxy.mjs), so certificate
 *   errors are ignored for localhost-style hosts only.
 * - E2E_ENGINES=all adds the NFR-8 engine projects: Firefox and desktop Safari (WebKit) and Edge,
 *   next to Pixel 7 / iPhone 14 / desktop Chrome. Without it the three base projects run.
 */
const baseURL = process.env.E2E_BASE_URL;
if (!baseURL) throw new Error('E2E_BASE_URL is required (e.g. https://localhost:3443)');

const host = new URL(baseURL).hostname;
const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';

/**
 * A stack has only a few live offers (TEST_PLAN §5; the 45 s and past-deadline ones are gone
 * within minutes) and specs that decline, accept or advance use them up. The nightly therefore
 * resets the stack between phases (e2e-stack/stack.sh reset), and E2E_PHASE picks the files:
 *   read      specs that only read, plus job.spec (one accept, then reads)
 *   mutating  everything else (decline, lifecycle, completion, account)
 * Unset runs every file. The ring smoke is selected with --grep @ring-smoke, on a fresh stack.
 */
const READ = /\/(login|auth-bff|nav|inbox|job)\.spec\.ts$/;
const phase = process.env.E2E_PHASE;
if (phase && phase !== 'read' && phase !== 'mutating')
  throw new Error(`E2E_PHASE must be read or mutating, got "${phase}"`);

const engines: Project[] = [
  {
    name: 'firefox-desktop',
    use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 800 } },
  },
  {
    name: 'webkit-desktop',
    use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 } },
  },
  {
    name: 'edge-desktop',
    use: { ...devices['Desktop Edge'], channel: 'msedge', viewport: { width: 1280, height: 800 } },
  },
];

const VISUAL = '**/visual/**';
function ignored() {
  return phase === 'mutating' ? [READ, VISUAL] : [VISUAL];
}

export default {
  ...base,
  // A shared stack has a handful of offers (TEST_PLAN §5): one worker keeps the specs from racing
  // each other for them. Skips are reported by e2e-stack/skip-report.mjs, never silent.
  // The mutating phase uses up offers, so a retry would find nothing and hide the first failure.
  retries: phase === 'mutating' ? 0 : base.retries,
  fullyParallel: false,
  workers: 1,
  reporter: [
    ['list'],
    ['html', { open: 'never' }],
    ['json', { outputFile: process.env.PW_JSON_OUTPUT ?? 'test-results/results.json' }],
    ...(process.env.CI ? [['github'] as ['github']] : []),
  ],
  use: {
    ...base.use,
    baseURL,
    // Only the local TLS front is self-signed. A ring has a real certificate and must verify.
    ignoreHTTPSErrors: local,
  },
  testMatch: phase === 'read' ? READ : '**/*.spec.ts',
  testIgnore: ignored(),
  // The visual baselines (M6-T3) are mock-API pixels: never run them against a live stack. A
  // project-level testIgnore replaces the top-level one, so each project repeats the full list.
  projects: [
    ...(base.projects ?? []).filter((p) => !p.name?.startsWith('visual-')),
    ...(process.env.E2E_ENGINES === 'all' ? engines : []),
  ].map((p) => ({ ...p, testIgnore: ignored() })),
  webServer: undefined,
};
