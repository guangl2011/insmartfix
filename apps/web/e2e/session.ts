import { expect, type BrowserContext, type Page } from '@playwright/test';
import { loginViaApi } from './login-throttle';

/**
 * Signs `page` in as the seeded contractor without a login request per test.
 *
 * The login endpoint is rate-limited (NFR-6, T-AUTH-8: 5 per minute per email and IP, 20 per hour
 * per email), so a suite that logs in before every test is refused (429) after a handful on a
 * live stack. The session cookie is fetched once per worker and put into each later context; if
 * the server no longer accepts it (a sign-out or revoke elsewhere in the run, T-AUTH-13), the
 * next call logs in again. M6-T8.
 */
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';

let cached: Awaited<ReturnType<BrowserContext['cookies']>> | null = null;

async function login(page: Page) {
  const res = await loginViaApi(page, EMAIL, PASSWORD);
  expect(res.status(), 'login must succeed (429 means the login rate limit was hit)').toBe(200);
  cached = await page.context().cookies();
}

export async function signInCached(page: Page) {
  await page.goto('/login');
  if (cached) {
    await page.context().addCookies(cached);
    const probe = await page.request.get('/api/v1/me/schedule');
    if (probe.ok()) return;
    await page.context().clearCookies();
    cached = null;
  }
  await login(page);
}

/**
 * The links of the Active group on the inbox, once the page has settled. The group is drawn only
 * when there is an active job and can trail the Offers group by a beat, so a count taken right
 * after `goto` reads 0 and the spec would skip with "no active job" on a stack that has one.
 */
export async function activeJobLinks(page: Page) {
  await expect(page.getByRole('region', { name: /Offers/ })).toBeVisible();
  const group = page.getByRole('region', { name: /Active/ });
  await group.waitFor({ timeout: 5_000 }).catch(() => undefined);
  return group.getByRole('link');
}
