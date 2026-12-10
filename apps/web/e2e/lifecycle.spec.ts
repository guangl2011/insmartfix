import { expect, test } from '@playwright/test';
import { seriousViolations } from './axe';

// M4-T8. Mutates the (mock or seeded) job, so it works on whatever is accepted or in progress and
// skips when nothing is left in this run.
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';

test.describe('Lifecycle', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    const res = await page.request.post('/api/auth/login', {
      data: { email: EMAIL, password: PASSWORD },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(res.status()).toBe(200);
  });

  test('T-LIFE-1, T-LIFE-2: confirm, advance, then Undo reverts the step', async ({ page }) => {
    await page.goto('/inbox');
    const active = page.getByRole('region', { name: /Active/ }).getByRole('link');
    test.skip((await active.count()) === 0, 'no active job in this run');
    await active.first().click();
    await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}$/);
    const primary = page.getByTestId('action-primary');
    const label = ((await primary.textContent()) ?? '').trim();
    test.skip(!/Mark en route|Mark arrived/.test(label), 'job is past the lifecycle steps');

    await primary.click();
    await expect(page.getByTestId('action-hint')).toContainText('This is logged.');
    await expect(primary).toHaveText('Confirm');
    expect(await seriousViolations(page)).toEqual([]);
    await primary.click();
    await expect(page.getByTestId('undo-notice')).toBeVisible();
    await expect(page.locator('[aria-current="step"]')).toHaveCount(1);
    await page.getByTestId('undo').click();
    await expect(primary).toHaveText(label); // back to the previous step
    await expect(page.getByTestId('undo-notice')).toHaveCount(0);
  });
});
