import { expect, test, request as pwRequest, type Page } from '@playwright/test';
import { seriousViolations } from './axe';

// M4-T11 Account. Runs against the mock API (DATA_SOURCE=mock) or the compose stack.
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';

async function signIn(page: Page) {
  await page.goto('/login');
  const res = await page.request.post('/api/auth/login', {
    data: { email: EMAIL, password: PASSWORD },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(res.status()).toBe(200);
  return ((await res.json()) as { user: { user_id: string } }).user.user_id;
}

/** What the app leaves on the device for a user: a draft, a cached packet and a queue. */
async function seedDevice(page: Page, uid: string) {
  await page.evaluate((u) => {
    localStorage.setItem(
      `draft:${u}:wo-1`,
      JSON.stringify({ v: 1, userId: u, woId: 'wo-1', updatedAt: 1, data: { notes: 'unsent' } }),
    );
    localStorage.setItem(`ifx:wo:${u}:wo-1`, '{"detail":{}}');
    localStorage.setItem(`queue:${u}`, '[]');
  }, uid);
}

const leftovers = (page: Page, uid: string) =>
  page.evaluate(
    (u) =>
      Object.keys(localStorage).filter(
        (k) =>
          k.startsWith(`draft:${u}:`) || k.startsWith(`ifx:wo:${u}:`) || k.startsWith(`queue:${u}`),
      ),
    uid,
  );

test.describe('T-ACCT-1: account', () => {
  test('shows identity, warns about unsent reports, signs out and wipes the device', async ({
    page,
    context,
    baseURL,
  }) => {
    const uid = await signIn(page);
    await page.goto('/account');
    await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible();
    await expect(page.getByTestId('account-name')).not.toBeEmpty();
    await expect(page.getByTestId('account-badge')).toContainText('Contractor ID');
    await expect(page.getByRole('link', { name: /Support/ })).toHaveAttribute('href', /^https:/);
    expect(await seriousViolations(page)).toEqual([]);

    // Sign out is a neutral (not brand) action in the sticky bar, and a field-sized target.
    await expect(page.getByTestId('action-primary')).toHaveAttribute('data-variant', 'secondary');
    const primary = page.getByTestId('action-primary');
    const box = await primary.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);

    await seedDevice(page, uid);
    const token = (await context.cookies()).find((c) => c.name === '__Host-ifx_session')!.value;

    await primary.click();
    await expect(page.getByTestId('signout-unsent')).toContainText('1 unsent job report');
    expect(await seriousViolations(page)).toEqual([]);
    await page.getByTestId('signout-confirm').click();

    await expect(page).toHaveURL(/\/login$/);
    expect(await leftovers(page, uid)).toEqual([]);
    expect((await context.cookies()).some((c) => c.name === '__Host-ifx_session')).toBe(false);
    await page.goto('/inbox');
    await expect(page).toHaveURL(/\/login$/);

    // T-AUTH-13: the old token is dead on the server, not just forgotten by the browser.
    const api = await pwRequest.newContext({
      baseURL,
      extraHTTPHeaders: { cookie: `__Host-ifx_session=${token}` },
    });
    expect((await api.get('/api/v1/me')).status()).toBe(401);
    await api.dispose();
  });

  test('offline: the identity card stays, Sign out is held with a reason', async ({
    page,
    context,
  }) => {
    await signIn(page);
    await page.goto('/account');
    await context.setOffline(true);
    await expect(page.getByTestId('offline-banner')).toContainText("You're offline");
    await expect(page.getByTestId('account-name')).toBeVisible();
    await expect(page.getByTestId('action-primary')).toBeDisabled();
    await expect(page.getByTestId('action-hint')).toContainText('Connect to sign out');
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test.describe('T-AUTH-13: session expiry keeps the same user work', () => {
  test('an expired session reaching /login keeps the draft, packet and queue for a re-login (FR-7.2)', async ({
    page,
    context,
  }) => {
    const uid = await signIn(page);
    await page.goto('/inbox');
    await seedDevice(page, uid);
    // The marker is written by the signed-in frame; wait for it before the session "expires".
    await expect.poll(() => page.evaluate(() => localStorage.getItem('ifx:session'))).toBe(uid);

    await context.clearCookies(); // the cookie ages out
    await page.goto('/inbox');
    await expect(page).toHaveURL(/\/login$/);
    // Unsent work survives expiry; only sign-out or a different user signing in wipes it.
    expect((await leftovers(page, uid)).length).toBeGreaterThan(0);
    expect(await page.evaluate(() => localStorage.getItem('ifx:session'))).toBe(uid);
    expect(await seriousViolations(page)).toEqual([]);
  });
});
