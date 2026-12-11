import { expect, test } from '@playwright/test';
import { seriousViolations } from '../axe';
import { openState, SCREEN_STATES } from '../screens';

// M6-T2 (web): T-A11Y-1, axe with 0 serious/critical on every screen x state (NFR-3).
// The matrix lives in ../screens.ts and is shared with the visual baselines.
for (const s of SCREEN_STATES) {
  test(`T-A11Y-1: axe clean on ${s.id}`, async ({ page }) => {
    await openState(page, s);
    expect(await seriousViolations(page)).toEqual([]);
  });
}
