import { expect, test } from '@playwright/test';
import { openState, SCREEN_STATES, signIn } from '../screens';

// The seeded inbox has an offer whose deadline is 45 s after the (mock) server starts and one at
// 4 min (TEST_PLAN §5). The baselines show the settled list (4 min and 12 min offers), so each
// worker first waits until the 45 s offer has expired. Run these projects on their own, against a
// freshly started server: tests that accept or decline change the seeded list.
test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
  });
  try {
    await signIn(page);
    await expect(async () => {
      await page.goto('/inbox');
      await expect(page.getByRole('region', { name: /Offers/ })).toBeVisible();
      await expect(page.getByText('Compressor tripping breaker')).toHaveCount(0);
    }).toPass({ timeout: 100_000, intervals: [2_000] });
  } finally {
    await page.close();
  }
});

// M6-T3 (web): T-THEME-1 visual half. One screenshot per screen x state x theme, per viewport
// project (visual-mobile, visual-desktop). Baselines live in ./visual.spec.ts-snapshots and are
// reviewed by the ux-designer for G2. Nothing is masked except what changes with the clock.
for (const theme of ['light', 'dark'] as const) {
  for (const s of SCREEN_STATES) {
    test(`T-THEME-1: ${s.id} (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await openState(page, s);
      await expect(page.locator('html')).toBeVisible();
      await expect(page).toHaveScreenshot(`${s.id}--${theme}.png`, {
        fullPage: true,
        animations: 'disabled',
        caret: 'hide',
        // SLA countdowns and relative times tick; their boxes stay, their text is not compared.
        mask: [page.locator('[data-state][aria-live]'), page.locator('time')],
        maxDiffPixelRatio: 0.002,
      });
    });
  }
}
