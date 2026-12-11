import { expect, test } from '@playwright/test';
import { seriousViolations } from './axe';

// M4-T9 (T-COMP-3 on web). Opens the completion form of any accepted or in-progress job and skips when none is left.
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';

test.describe('Completion form', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    const res = await page.request.post('/api/auth/login', {
      data: { email: EMAIL, password: PASSWORD },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(res.status()).toBe(200);
  });

  test('T-COMP-3: fill the form, reload, and the draft is restored', async ({ page }) => {
    await page.goto('/inbox');
    const active = page.getByRole('region', { name: /Active/ }).getByRole('link');
    test.skip((await active.count()) === 0, 'no active job in this run');
    const href = await active.first().getAttribute('href');
    await page.goto(`${href}/complete`);
    test.skip(!/\/complete$/.test(page.url()), 'job is not in progress in this run');

    await expect(page.getByTestId('completion-form')).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    const note = `e2e note ${Date.now()}`;
    await page.getByTestId('notes').fill(note);
    await page.getByTestId('action-primary').click();
    await expect(page.getByText('Draft saved on this device.')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('notes')).toHaveValue(note);
    await expect(page.getByTestId('draft-restored')).toContainText('Restored your draft.');
    expect(await seriousViolations(page)).toEqual([]);
  });
});
