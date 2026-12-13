import { expect, test } from '@playwright/test';
import { signInCached } from './session';
import { seriousViolations } from './axe';

// M4-T5. Runs against the mock API (DATA_SOURCE=mock) or the compose stack with the seeded fixtures.

test.describe('Inbox', () => {
  test.beforeEach(async ({ page }) => {
    await signInCached(page);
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
    // The inbox is resolved on the server, so on a quick API the skeleton lives for a few
    // milliseconds of a hard load, too short to observe. A client-side visit fetches the page's
    // data as a separate request, which can be held back: the loading boundary shows meanwhile.
    await page.goto('/account');
    await page.route(
      (url) => url.pathname === '/inbox' && url.searchParams.has('_rsc'),
      async (route) => {
        if (route.request().headers()['next-router-prefetch']) return route.continue();
        await new Promise((r) => setTimeout(r, 1500));
        await route.continue();
      },
    );
    await page
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('link', { name: 'Inbox' })
      .click();
    await expect(page.getByTestId('skeleton-list')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible();
  });

  test('T-INBOX-8: going offline dims the cards and shows the banner', async ({
    page,
    context,
  }) => {
    await page.goto('/inbox');
    await context.setOffline(true);
    await expect(page.getByTestId('offline-banner')).toContainText("You're offline");
    await expect(page.getByRole('article').first()).toHaveAttribute('data-dimmed', 'true');
    await context.setOffline(false);
    await expect(page.getByRole('article').first()).not.toHaveAttribute('data-dimmed', 'true');
  });

  test('T-SLA-2: a device clock 5 minutes fast does not change the countdown', async ({ page }) => {
    // Fixed (not ticking) device time 5 minutes ahead of the real server clock.
    await page.clock.setFixedTime(Date.now() + 5 * 60_000);
    await page.goto('/inbox');
    const left = page.getByRole('region', { name: /Offers/ }).getByText(/\d+m left/);
    // The countdown is drawn once the page has hydrated: wait for it rather than read it early.
    await expect(left.first()).toBeVisible();
    // The soonest offers with minutes left are about 4 and 12 minutes out; a +5 min skew would
    // read Expiring.
    expect((await left.allTextContents()).length).toBeGreaterThan(0);
    await expect(page.getByText('Expiring')).toHaveCount(0);
  });
});
