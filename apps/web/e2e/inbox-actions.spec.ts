import { expect, test } from '@playwright/test';
import { seriousViolations } from './axe';

// M4-T6. Mutates the (mock or seeded) schedule, so each test uses what is there and skips when the
// offers have already been taken by an earlier project in the same run.
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';

test.describe('Inbox actions', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    const res = await page.request.post('/api/auth/login', {
      data: { email: EMAIL, password: PASSWORD },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(res.status()).toBe(200);
  });

  test('T-DEC-1: Skip declines in one tap and the card leaves', async ({ page }) => {
    await page.goto('/inbox');
    const offers = page.getByRole('region', { name: /Offers/ }).getByRole('article');
    test.skip((await offers.count()) < 2, 'no spare offer left in this run');
    const last = offers.last();
    const id = (await last.getAttribute('data-testid'))!;
    await last.getByRole('button', { name: 'Decline' }).click();
    const sheet = page.getByRole('dialog', { name: 'Decline offer?' });
    expect(await seriousViolations(page)).toEqual([]);
    await sheet.getByRole('button', { name: /Skip/ }).click();
    await expect(page.getByTestId(id)).toHaveCount(0);
  });

  test('T-DEC-1: the sheet is dismissible', async ({ page }) => {
    await page.goto('/inbox');
    const offers = page.getByRole('region', { name: /Offers/ }).getByRole('article');
    test.skip((await offers.count()) === 0, 'no offers left in this run');
    await offers.first().getByRole('button', { name: 'Decline' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('T-INBOX-8: offline disables Accept and Decline', async ({ page, context }) => {
    await page.goto('/inbox');
    const offers = page.getByRole('region', { name: /Offers/ }).getByRole('article');
    test.skip((await offers.count()) === 0, 'no offers left in this run');
    await context.setOffline(true);
    await expect(offers.first().getByRole('button', { name: /Accept/ })).toBeDisabled();
    await expect(offers.first().getByRole('button', { name: 'Decline' })).toBeDisabled();
    await context.setOffline(false);
    await expect(offers.first().getByRole('button', { name: /Accept/ })).toBeEnabled();
  });

  test('FR-4.1: Accept opens the job', async ({ page }) => {
    await page.goto('/inbox');
    const offers = page.getByRole('region', { name: /Offers/ }).getByRole('article');
    test.skip((await offers.count()) === 0, 'no offers left in this run');
    await offers
      .first()
      .getByRole('button', { name: /Accept/ })
      .click();
    await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}$/);
  });
});
