import { expect, test } from '@playwright/test';
import { HEAL_JITTER_MS, SELF_HEAL_MS, record, serverError, signIn } from './support';

// M6-T1 (web half), nightly only (@resilience). FR-2.5, FR-2.7, NFR-5.
// Inbox refresh failures keep the last list; the inbox heals itself within 20 s once the API is back.
const SCHEDULE = '**/api/v1/me/schedule';

test.describe('Inbox resilience @resilience', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('T-INBOX-4: a refresh that returns 500 keeps the last list, shows the error + Retry, and self-heals within 20 s', async ({
    page,
  }, info) => {
    test.setTimeout(120_000);
    await page.goto('/inbox');
    // Offers legitimately expire while a test runs; Active cards are the stable part of the list.
    const offers = page.getByRole('region', { name: /Active/ }).getByRole('article');
    await expect(page.getByRole('heading', { name: /^Active/ })).toBeVisible();
    test.skip((await offers.count()) === 0, 'no active job in this run');
    const before = await offers.count();

    await page.route(SCHEDULE, (route) => route.fulfill(serverError));
    // The poll fires every 20 s; the failing one is the first after the route is installed.
    await expect(page.getByTestId('inbox-error')).toBeVisible({ timeout: SELF_HEAL_MS + 5_000 });
    expect(await offers.count()).toBe(before); // last list kept, not blanked
    await expect(
      page.getByTestId('inbox-error').getByRole('button', { name: /retry/i }),
    ).toBeVisible();

    // Recovery with NO user action: the next poll clears the error.
    await page.unroute(SCHEDULE);
    const t0 = Date.now();
    await expect(page.getByTestId('inbox-error')).toHaveCount(0, {
      timeout: SELF_HEAL_MS + HEAL_JITTER_MS,
    });
    const healed = Date.now() - t0;
    record(info, 'inbox-self-heal-ms', healed);
    expect(healed).toBeLessThanOrEqual(SELF_HEAL_MS + HEAL_JITTER_MS);
    expect(await offers.count()).toBe(before);
  });

  test('T-INBOX-4: a refresh that times out keeps the last list; Retry recovers it', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.goto('/inbox');
    // Offers legitimately expire while a test runs; Active cards are the stable part of the list.
    const offers = page.getByRole('region', { name: /Active/ }).getByRole('article');
    await expect(page.getByRole('heading', { name: /^Active/ })).toBeVisible();
    test.skip((await offers.count()) === 0, 'no active job in this run');
    const before = await offers.count();

    // A connection that never answers is aborted by the browser as a timeout.
    await page.route(SCHEDULE, (route) => route.abort('timedout'));
    await expect(page.getByTestId('inbox-error')).toBeVisible({ timeout: SELF_HEAL_MS + 5_000 });
    expect(await offers.count()).toBe(before);

    await page.unroute(SCHEDULE);
    await page.getByTestId('inbox-error').getByRole('button', { name: /retry/i }).click();
    await expect(page.getByTestId('inbox-error')).toHaveCount(0);
    await expect(offers).toHaveCount(before);
  });

  test('T-INBOX-8: offline shows the banner and read-only cards; reconnecting heals within 20 s', async ({
    page,
    context,
  }, info) => {
    await page.goto('/inbox');
    await expect(page.getByRole('article').first()).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByTestId('offline-banner')).toContainText("You're offline");
    await expect(page.getByRole('article').first()).toHaveAttribute('data-dimmed', 'true');

    await context.setOffline(false);
    const t0 = Date.now();
    await expect(page.getByTestId('offline-banner')).toBeHidden({ timeout: SELF_HEAL_MS });
    await expect(page.getByRole('article').first()).not.toHaveAttribute('data-dimmed', 'true', {
      timeout: SELF_HEAL_MS,
    });
    const healed = Date.now() - t0;
    record(info, 'inbox-reconnect-heal-ms', healed);
    expect(healed).toBeLessThanOrEqual(SELF_HEAL_MS);
  });
});

test.describe('Clock skew @resilience', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  async function offerLabels(page: import('@playwright/test').Page) {
    await page.goto('/inbox');
    const offers = page.getByRole('region', { name: /Offers/ });
    await expect(page.getByRole('article').first()).toBeVisible();
    return offers.getByTestId(/^offer-.+-sla$/).allTextContents();
  }

  for (const skewMin of [-5, 5]) {
    test(`T-SLA-2: a device clock ${skewMin > 0 ? '+' : ''}${skewMin} min off leaves the countdown on server time`, async ({
      page,
    }) => {
      // Baseline with the true device clock.
      const base = await offerLabels(page);
      test.skip(base.length === 0, 'no open offer in this run (offers expire with time)');
      // Fixed device time skewed against the real server clock.
      await page.clock.setFixedTime(Date.now() + skewMin * 60_000);
      const skewed = await offerLabels(page);
      // The countdown is derived from the server's clock (FR-2.4): same labels, within a minute
      // of drift between the two page loads, and never a spurious "Expiring".
      expect(skewed.length).toBe(base.length);
      const minutes = (l: string) => Number(/(\d+)m/.exec(l)?.[1] ?? 0);
      base.forEach((b, i) => {
        expect(Math.abs(minutes(skewed[i]!) - minutes(b))).toBeLessThanOrEqual(1);
      });
      if (!base.some((l) => /Expiring/.test(l)))
        expect(skewed.some((l) => /Expiring/.test(l))).toBe(false);
    });
  }
});
