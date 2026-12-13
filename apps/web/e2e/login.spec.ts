import { expect, test } from '@playwright/test';
import { seriousViolations } from './axe';
import { awaitLoginSlot } from './login-throttle';

// M4-T4. Runs against the mock API (DATA_SOURCE=mock) or the compose stack.
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';

test.describe('Login', () => {
  test('T-AUTH-1: valid login lands on the inbox', async ({ page }) => {
    await page.goto('/login');
    expect(await seriousViolations(page)).toEqual([]);
    const signIn = page.getByRole('button', { name: 'Sign in' });
    await expect(signIn).toBeDisabled();
    await page.getByLabel('Email').fill(EMAIL);
    await expect(signIn).toBeDisabled();
    await page.getByLabel('Password').fill(PASSWORD);
    await expect(signIn).toBeEnabled();
    await awaitLoginSlot();
    await signIn.click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible();
    expect(await page.evaluate(() => document.cookie)).not.toContain('ifx_session');
  });

  test('T-AUTH-2: bad credentials keep the fields and show the message', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(EMAIL);
    await page.getByLabel('Password').fill('wrong-password');
    await awaitLoginSlot();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toHaveText(
      'Email or password is incorrect',
    );
    await expect(page.getByLabel('Email')).toHaveValue(EMAIL);
    await expect(page.getByLabel('Password')).toHaveValue('wrong-password');
    await expect(page).toHaveURL(/\/login$/);
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('T-AUTH-3: network down shows the connection message and Retry works', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(EMAIL);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.route('**/api/auth/login', (route) => route.abort('connectionfailed'));
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toHaveText(
      "Can't reach InsmartFix. Check your connection and try again.",
    );
    expect(await seriousViolations(page)).toEqual([]);
    await page.unroute('**/api/auth/login');
    await awaitLoginSlot();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page).toHaveURL(/\/inbox$/);
  });
});
