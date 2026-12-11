import { defineConfig, devices } from '@playwright/test';

/**
 * Web E2E (TEST_PLAN §2): Pixel 7, iPhone 14 and desktop projects.
 *
 * - E2E_BASE_URL set (CI, local-stack): run against that server, e.g. the compose stack on :3000.
 * - unset: build-once `next start` on :3000 is launched for you (DATA_SOURCE=mock).
 * - PW_IPHONE_ENGINE=chromium emulates the iPhone 14 viewport in Chromium for hosts without
 *   WebKit installed; CI installs WebKit so iPhone 14 runs on the real Safari engine.
 */
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const iphoneOnChromium = process.env.PW_IPHONE_ENGINE === 'chromium';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }], ['github']] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'pixel7', testIgnore: '**/visual/**', use: { ...devices['Pixel 7'] } },
    {
      name: 'iphone14',
      testIgnore: '**/visual/**',
      use: {
        ...devices['iPhone 14'],
        ...(iphoneOnChromium
          ? { browserName: 'chromium' as const, defaultBrowserType: 'chromium' as const }
          : {}),
      },
    },
    {
      name: 'desktop',
      testIgnore: '**/visual/**',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    // Visual baselines (M6-T3): Chromium only, device scale 1 so the images stay small and
    // deterministic. The iPhone engine differences are covered by the functional projects.
    {
      name: 'visual-mobile',
      testMatch: '**/visual/**',
      use: { ...devices['Pixel 7'], deviceScaleFactor: 1 },
    },
    {
      name: 'visual-desktop',
      testMatch: '**/visual/**',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'pnpm start',
        url: `${baseURL}/api/healthz`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        env: {
          DATA_SOURCE: process.env.DATA_SOURCE ?? 'mock',
          // `next start` is NODE_ENV=production; this opts the local mock run in explicitly.
          INSMARTFIX_ALLOW_MOCK_IN_PRODUCTION: '1',
          // No public origin on a local run: the BFF derives it from the request Host.
          INSMARTFIX_ALLOW_HOST_ORIGIN: '1',
        },
      },
});
