import { expect, test } from '@playwright/test';
import { measureErgonomics } from '../../../../tools/ergo-measure/measure';
import { openState, SCREEN_STATES } from '../screens';

// M6-T2 (web): T-ERGO-1, every interactive element >= 44 x 44 CSS px and body text >= 16 px
// (NFR-2), measured from real bounding boxes and computed styles on every screen x state.
for (const s of SCREEN_STATES) {
  test(`T-ERGO-1: 44px targets and 16px text on ${s.id}`, async ({ page }) => {
    await openState(page, s);
    expect(await measureErgonomics(page)).toEqual([]);
  });
}
