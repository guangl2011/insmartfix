import { expect, test } from '@playwright/test';
import { seriousViolations } from './axe';

// M4-T2 shell. Runs against the mock API (DATA_SOURCE=mock) or the compose stack.
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';

test.describe('T-NAV-1: app shell and routes', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    const res = await page.request.post('/api/auth/login', {
      data: { email: EMAIL, password: PASSWORD },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(res.status()).toBe(200);
  });

  test('two nav items and a disabled Voice stub; routes resolve', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/inbox$/);
    const nav = page.getByRole('navigation', { name: 'Primary' });
    await expect(nav.getByRole('link')).toHaveText(['Inbox', 'Account']);
    await expect(nav.getByRole('link', { name: 'Inbox' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('button', { name: /Voice intake/ })).toBeDisabled();
    expect(await seriousViolations(page)).toEqual([]);

    await nav.getByRole('link', { name: 'Account' }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Account' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('nav targets are at least 44 px and body text at least 16 px (T-ERGO-1 slice)', async ({
    page,
  }) => {
    await page.goto('/inbox');
    for (const el of await page
      .getByRole('navigation', { name: 'Primary' })
      .locator('a, button')
      .all()) {
      const box = await el.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
    }
    const size = await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
    expect(size).toBeGreaterThanOrEqual(16);
  });

  test('going offline shows the banner and coming back clears it', async ({ page, context }) => {
    await page.goto('/inbox');
    const banner = page.getByTestId('offline-banner');
    await expect(banner).toBeEmpty();
    await context.setOffline(true);
    await expect(banner).toContainText("You're offline");
    await context.setOffline(false);
    await expect(banner).toBeEmpty();
  });

  test('a signed-out visitor is sent to /login', async ({ page, context }) => {
    await context.clearCookies();
    await page.goto('/inbox');
    await expect(page).toHaveURL(/\/login$/);
    expect(await seriousViolations(page)).toEqual([]);
  });
});
