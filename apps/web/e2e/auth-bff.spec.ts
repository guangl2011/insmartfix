import { expect, test } from '@playwright/test';
import { seriousViolations } from './axe';

// M4-T3 (BFF auth + proxy). Runs against the mock API (`DATA_SOURCE=mock`) or the compose stack.
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';

test.describe('BFF auth + proxy', () => {
  test('T-AUTH-4: the session is an httpOnly __Host- cookie and no JS can read a token', async ({
    page,
    context,
  }) => {
    await page.goto('/login');
    expect(await seriousViolations(page)).toEqual([]);

    const res = await page.request.post('/api/auth/login', {
      data: { email: EMAIL, password: PASSWORD },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).not.toContain('access_token');

    const [cookie] = (await context.cookies()).filter((c) => c.name === '__Host-ifx_session');
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
    expect(cookie!.expires).toBeGreaterThan(Date.now() / 1000);

    await page.goto('/login');
    expect(await page.evaluate(() => document.cookie)).not.toContain('ifx_session');
    const stored = await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    );
    expect(stored).not.toContain(cookie!.value);
  });

  test('T-AUTH-7: a client-sent contractor id cannot act as another contractor', async ({
    page,
  }) => {
    await page.goto('/login');
    const origin = new URL(page.url()).origin;
    await page.request.post('/api/auth/login', {
      data: { email: EMAIL, password: PASSWORD },
      headers: { origin },
    });
    const mine = await page.request.get('/api/v1/me/schedule');
    expect(mine.status()).toBe(200);
    const spoofed = await page.request.get(
      '/api/v1/contractor/00000000-0000-4000-8000-000000000c02/schedule',
    );
    expect(spoofed.status()).toBe(404);
    const withQuery = await page.request.get(
      '/api/v1/me/schedule?contractor_id=00000000-0000-4000-8000-000000000c02',
    );
    expect(await withQuery.json()).toEqual(
      await mine.json().then((j) => ({ ...j, server_time: expect.any(String) })),
    );
  });

  test('T-AUTH-17: traversal, encoded paths, __test and cross-origin writes are refused', async ({
    page,
  }) => {
    await page.goto('/login');
    const origin = new URL(page.url()).origin;
    await page.request.post('/api/auth/login', {
      data: { email: EMAIL, password: PASSWORD },
      headers: { origin },
    });
    for (const path of [
      '/api/v1/me/%2e%2e/healthz',
      '/api/v1/me%2fschedule',
      '/api/v1/__test/clock',
    ])
      expect((await page.request.get(path)).status()).toBeGreaterThanOrEqual(400);

    const cross = await page.request.post('/api/auth/logout', {
      headers: { origin: 'https://evil.test', 'sec-fetch-site': 'cross-site' },
    });
    expect(cross.status()).toBe(403);
    expect((await page.request.get('/api/v1/me')).status()).toBe(200); // still signed in
  });

  test('unauthenticated pages redirect to /login and logout ends the session', async ({ page }) => {
    await page.goto('/login');
    const origin = new URL(page.url()).origin;
    const res = await page.request.get('/inbox', { maxRedirects: 0 });
    expect(res.status()).toBe(307);
    expect(res.headers()['location']).toContain('/login');

    await page.request.post('/api/auth/login', {
      data: { email: EMAIL, password: PASSWORD },
      headers: { origin },
    });
    expect((await page.request.get('/api/v1/me')).status()).toBe(200);
    expect((await page.request.post('/api/auth/logout', { headers: { origin } })).status()).toBe(
      204,
    );
    expect((await page.request.get('/api/v1/me')).status()).toBe(401);
  });

  test('security headers are present', async ({ page }) => {
    const res = await page.request.get('/');
    const h = res.headers();
    expect(h['strict-transport-security']).toContain('max-age=');
    expect(h['content-security-policy']).toContain("default-src 'self'");
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['x-content-type-options']).toBe('nosniff');
  });
});
