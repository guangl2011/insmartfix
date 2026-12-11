import { expect, test } from '@playwright/test';
import { openState, SCREEN_STATES } from '../screens';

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
