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

  test('T-DEC-1: a failed decline shows its message above the open sheet', async ({ page }) => {
    await page.goto('/inbox');
    const offers = page.getByRole('region', { name: /Offers/ }).getByRole('article');
    test.skip((await offers.count()) === 0, 'no offers left in this run');
    await page.route('**/api/v1/me/decline/*', (route) => route.abort('connectionfailed'));
    await offers
      .first()
      .getByRole('button', { name: /Decline/ })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: /Skip/ }).click();
    const toast = page.getByTestId('toast');
    await expect(toast).toContainText("Couldn't decline");
    await expect(page.getByRole('dialog')).toBeVisible(); // the sheet is still open
    // jsdom has no stacking, so check the real paint order: the topmost element at the toast's
    // centre must be the toast itself, not the sheet's scrim or panel.
    const covered = await toast.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !(top && (top === el || el.contains(top)));
    });
    expect(covered).toBe(false);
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
