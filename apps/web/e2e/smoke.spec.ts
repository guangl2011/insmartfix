import { expect, test } from '@playwright/test';

// M0 scaffold smoke: the app shell renders on every project. Feature E2E (T-* IDs) arrives in M4.
test('home renders the app shell @smoke', async ({ page }) => {
  const res = await page.goto('/status');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'InsmartFix' })).toBeVisible();
  await expect(page).toHaveTitle('InsmartFix');
});

test('web server reaches the API when DATA_SOURCE=live @smoke', async ({ page }) => {
  test.skip(process.env.E2E_EXPECT_LIVE !== '1', 'only meaningful against the compose stack');
  await page.goto('/status');
  await expect(page.getByTestId('data-source')).toHaveText('live');
  await expect(page.getByTestId('api-status')).toHaveText('API connected');
});

// LAUNCH_PLAN §3 smoke flow, run after every deploy at every ring: login -> inbox -> open -> accept
// -> arrive -> complete, as a seeded smoke account. Tagged @ring-smoke (not @smoke: that tag is the
// per-PR gate, and this one mutates a work order, so it runs once per stack, not three times in
// parallel). Against a ring:
//
//   E2E_BASE_URL=https://staging.example SEED_PASSWORD=... E2E_EMAIL=marco@test.insmart.ai \
//     pnpm --filter @insmartfix/web e2e:smoke:ring
//
// Against a stack or ring it never skips: an empty inbox is a failed smoke (reseed), because a
// smoke that quietly does nothing is worse than none. Without E2E_BASE_URL (the default mock run,
// three projects in parallel) it is skipped, since it uses up an offer.
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';

// A retry after the accept would take a second offer and report a real failure as merely flaky.
test.describe('ring smoke', () => {
  test.describe.configure({ retries: 0 });

  test('LAUNCH_PLAN §3: login, inbox, open, accept, arrive, complete @ring-smoke', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    test.skip(
      !process.env.E2E_BASE_URL,
      'uses up an offer: run it against a stack or ring (pnpm e2e:smoke:ring), not in the default mock run',
    );
    if (process.env.E2E_BASE_URL && !process.env.SEED_PASSWORD)
      throw new Error('SEED_PASSWORD is required for the ring smoke (the smoke account password)');
    const offers = () => page.getByRole('region', { name: /Offers/ }).getByRole('link');

    // login (T-AUTH-1)
    await page.goto('/login');
    await page.getByLabel('Email').fill(EMAIL);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible();

    // inbox -> open -> accept. Offers another run took (or whose clock ran out) are skipped over.
    await expect(offers().first()).toBeVisible();
    const hrefs = await offers().evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
    expect(hrefs.length, 'the inbox lists at least one offer').toBeGreaterThan(0);
    let accepted: string | null = null;
    for (const href of hrefs) {
      await page.locator(`a[href="${href}"]`).first().click();
      await expect(page).toHaveURL((u) => u.pathname === new URL(href, u).pathname);
      const primary = page.getByTestId('action-primary');
      // An expired or taken offer may show no action at all: move on to the next one.
      const label = await primary.textContent({ timeout: 10_000 }).catch(() => null);
      if (label?.trim() === 'Accept') {
        await primary.click();
        const ok = await expect(page.getByTestId('detail-state'))
          .toHaveText(/Accepted/, { timeout: 10_000 })
          .then(() => true)
          .catch(() => false);
        // The click went out: an unconfirmed accept must fail the smoke, not move on and accept
        // a second offer behind a slow first one.
        expect(ok, 'Accept was sent but the job never showed as Accepted').toBe(true);
        accepted = href;
        break;
      }
      await page.goto('/inbox');
      await expect(offers().first()).toBeVisible();
    }
    expect(accepted, 'one offer could be accepted').not.toBeNull();

    // en route -> arrived: each step is the action, then Confirm.
    const primary = page.getByTestId('action-primary');
    await expect(primary).toHaveText('Mark en route');
    for (const [step, next] of [
      ['Mark en route', 'Mark arrived'],
      ['Mark arrived', 'Start completion'],
    ] as const) {
      await expect(primary).toHaveText(step);
      await primary.click();
      await expect(primary).toHaveText('Confirm');
      await primary.click();
      await expect(primary).toHaveText(next);
    }

    // complete (T-COMP-7): predicted code first, matched, hours, notes.
    await primary.click();
    await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}\/complete$/);
    await expect(page.getByTestId('completion-form')).toBeVisible();
    // The code list, not the first radio on the page: while the catalog loads that is "matched".
    await page.getByRole('radiogroup', { name: 'Failure code' }).getByRole('radio').first().click();
    await page.getByTestId('matched-yes').click();
    await page.getByTestId('labor-hours').fill('1.5');
    await page.getByTestId('notes').fill(`ring smoke ${new Date().toISOString()}`);
    await page.getByTestId('action-primary').click();
    await expect(page.getByTestId('completion-success')).toContainText(/^Logged\. This updates /, {
      timeout: 30_000,
    });
  });
});
