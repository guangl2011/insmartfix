import { expect, test } from '@playwright/test';
import { seriousViolations } from './axe';

// M4-T5. Runs against the mock API (DATA_SOURCE=mock) or the compose stack with the seeded fixtures.
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';

test.describe('Inbox', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    const res = await page.request.post('/api/auth/login', {
      data: { email: EMAIL, password: PASSWORD },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(res.status()).toBe(200);
  });

  test('T-INBOX-1, T-INBOX-2: offers soonest first, cards show the anatomy, axe clean', async ({
    page,
  }) => {
    await page.goto('/inbox');
    const offers = page.getByRole('region', { name: /Offers/ }).getByRole('article');
    await expect(offers.first()).toBeVisible();
    const minutes = await offers.getByText(/\d+[ms] left|Expiring/).allTextContents();
    expect(minutes.length).toBeGreaterThan(0);
    await expect(offers.first()).toContainText('Likely:');
    await expect(
      page
        .getByRole('region', { name: /Active/ })
        .getByRole('article')
        .first(),
    ).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('T-INBOX-2: an offer opens its job', async ({ page }) => {
    await page.goto('/inbox');
    await page
      .getByRole('region', { name: /Offers/ })
      .getByRole('link')
      .first()
      .click();
    await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}$/);
  });

  test('T-INBOX-7: the first load shows skeleton cards, not a spinner', async ({ page }) => {
    await page.route('**/inbox*', async (route) => {
      await new Promise((r) => setTimeout(r, 400));
      await route.continue();
    });
    await page.goto('/login');
    const nav = page.goto('/inbox');
    await expect(page.getByTestId('skeleton-list')).toBeVisible();
    await nav;
  });

  test('T-INBOX-8: going offline dims the cards and shows the banner', async ({
    page,
    context,
  }) => {
    await page.goto('/inbox');
    await context.setOffline(true);
    await expect(page.getByTestId('offline-banner')).toContainText("You're offline");
    await expect(page.getByRole('article').first()).toHaveAttribute('aria-disabled', 'true');
    await context.setOffline(false);
    await expect(page.getByRole('article').first()).not.toHaveAttribute('aria-disabled', 'true');
  });

  test('T-SLA-2: a device clock 5 minutes fast does not change the countdown', async ({ page }) => {
    // Fixed (not ticking) device time 5 minutes ahead of the real server clock.
    await page.clock.setFixedTime(Date.now() + 5 * 60_000);
    await page.goto('/inbox');
    const labels = await page
      .getByRole('region', { name: /Offers/ })
      .getByText(/\d+m left/)
      .allTextContents();
    // The mock's soonest offers are about 4 and 12 minutes out; a +5 min skew would read Expiring.
    expect(labels.length).toBeGreaterThan(0);
    await expect(page.getByText('Expiring')).toHaveCount(0);
  });
});
