import { expect, test } from '@playwright/test';
import { signInCached } from './session';
import { seriousViolations } from './axe';

// M4-T7. Runs against the mock API (DATA_SOURCE=mock) or the compose stack with the seeded fixtures.

test.describe('Work-order detail', () => {
  test.beforeEach(async ({ page }) => {
    await signInCached(page);
  });

  /**
   * Opens the soonest job WITH a packet ("Likely:" teaser). The seed's 45 s offer lapses within a
   * minute, after which the soonest offer is AHU-NEW-01, which has no packet by design (FR-3.4).
   * `offerOnly: false` also takes an active job when no offer with a packet is left (the spec
   * before it accepted it): the seeded active jobs are RTU-04 too.
   */
  async function openFirstOffer(page: import('@playwright/test').Page, offerOnly = true) {
    await page.goto('/inbox');
    const scope = offerOnly ? page.getByRole('region', { name: /Offers/ }) : page.locator('main');
    const link = scope
      .getByRole('article')
      .filter({ hasText: 'Likely:' })
      .first()
      .getByRole('link');
    await link.click();
    await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}$/);
  }

  test('T-WO-1, T-WO-2: the briefing renders, axe clean, with the nav stepped aside', async ({
    page,
  }) => {
    await openFirstOffer(page);
    await expect(page.getByTestId('detail-header')).toBeVisible();
    await expect(page.getByTestId('decision-summary')).toBeVisible();
    await expect(page.getByTestId('packet-identity')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
    await page.getByTestId('decision-evidence-toggle').click();
    await expect(page.getByTestId('decision-evidence')).toBeVisible();
  });

  test('T-WO-5: the action bar stays pinned while the packet scrolls', async ({ page }) => {
    await openFirstOffer(page);
    const bar = page.getByTestId('action-bar');
    await expect(page.getByTestId('action-primary')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const box = await bar.boundingBox();
    const vh = page.viewportSize()!.height;
    expect(box!.y + box!.height).toBeGreaterThan(vh - 2);
    expect(box!.y).toBeLessThan(vh);
    await expect(page.locator('[data-variant="primary"]')).toHaveCount(1);
  });

  test('T-ACC-1: Accept turns the offer into an accepted job without another page load', async ({
    page,
  }) => {
    await openFirstOffer(page);
    const primary = page.getByTestId('action-primary');
    test.skip(
      (await primary.textContent())?.trim() !== 'Accept',
      'offer already taken in this run',
    );
    await primary.click();
    await expect(page.getByTestId('detail-state')).toHaveText(/Accepted/);
    await expect(page.getByTestId('action-primary')).toHaveText('Mark en route');
    await expect(page.getByTestId('decision-summary')).toBeVisible();
  });

  test('T-WO-6: offline keeps the packet and makes the bar read-only', async ({
    page,
    context,
  }) => {
    await openFirstOffer(page, false);
    await context.setOffline(true);
    await expect(page.getByTestId('offline-banner')).toContainText("You're offline");
    await expect(page.getByTestId('decision-summary')).toBeVisible();
    await expect(page.getByTestId('action-primary')).toBeDisabled();
    await context.setOffline(false);
  });

  // @smoke: runs in the PR gate against the compose stack, because the offline read has to be seen
  // in a real browser (a client-side navigation with no signal falls back to a full page load).
  test('T-WO-6: a job opened online can be read offline from the inbox @smoke', async ({
    page,
    context,
    browserName,
    baseURL,
  }) => {
    // The session cookie is `__Host-` + Secure. WebKit refuses it on plain http, so the https
    // front (e2e-stack/tls-proxy.mjs, playwright.stack.config.ts) is required; only a local
    // run on the default http config lands here, and it is reported as skipped, not failed.
    test.skip(
      browserName === 'webkit' && !baseURL?.startsWith('https:'),
      'WebKit needs an https base URL to keep the __Host- session cookie (use e2e:stack)',
    );
    await page.goto('/inbox');
    // Offers are listed soonest deadline first, and the seed's soonest one expires 45 s after the
    // seed. The last one (12 min) cannot lapse while this test runs.
    const link = page
      .getByRole('region', { name: /Offers/ })
      .getByRole('link')
      .last();
    const href = (await link.getAttribute('href'))!;
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByTestId('detail-header')).toBeVisible();
    // The detail is cached on the device once it has rendered.
    await page.waitForFunction(() =>
      Object.keys(localStorage).some((k) => k.startsWith('ifx:wo:')),
    );
    await page.getByTestId('detail-back').click();
    await expect(page).toHaveURL(/\/inbox$/);

    await context.setOffline(true);
    // `JobLink` branches on the connectivity event, so wait for it before tapping (no race).
    await expect(page.getByTestId('offline-banner')).toContainText("You're offline");
    await page.locator(`a[href="${href}"]`).first().click();
    await expect(page.getByTestId('detail-stale')).toContainText("You're offline");
    await expect(page.getByTestId('detail-header')).toBeVisible();
    await expect(
      page.getByTestId('decision-summary').or(page.getByTestId('packet-no-history')),
    ).toBeVisible();
    await expect(page.getByTestId('action-primary')).toBeDisabled();
    await page.getByTestId('detail-back').click();
    await expect(page.getByRole('region', { name: /Offers/ })).toBeVisible();
    await context.setOffline(false);
  });

  test('a job that is not yours is "no longer available"', async ({ page }) => {
    await page.goto('/jobs/00000000-0000-4000-8000-000000000507');
    await expect(page.getByTestId('detail-gone')).toContainText('This job is no longer available.');
    expect(await seriousViolations(page)).toEqual([]);
  });
});
