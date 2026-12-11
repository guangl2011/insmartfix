import { expect, type Page } from '@playwright/test';

/**
 * Every web screen x state the app can show against the mock API (and the seeded compose stack).
 * Shared by the a11y/ergonomics audit (M6-T2) and the visual baselines (M6-T3), so both cover the
 * same matrix by construction.
 */
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';
// A job id that is not the contractor's: renders "no longer available".
const FOREIGN_JOB = '/jobs/00000000-0000-4000-8000-000000000507';

export async function signIn(page: Page) {
  await page.goto('/login');
  const res = await page.request.post('/api/auth/login', {
    data: { email: EMAIL, password: PASSWORD },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(res.status()).toBe(200);
}

export interface ScreenState {
  /** Stable id: `<screen>--<state>`; also the screenshot file name. */
  id: string;
  screen: 'login' | 'inbox' | 'detail' | 'completion' | 'account';
  auth: boolean;
  /** Drives the page into the state. Resolves when it is stable. */
  open: (page: Page) => Promise<void>;
}

const hrefIn = async (page: Page, region: RegExp) => {
  await page.goto('/inbox');
  const link = page.getByRole('region', { name: region }).getByRole('link').first();
  await expect(link).toBeVisible();
  return (await link.getAttribute('href'))!;
};

export const SCREEN_STATES: ScreenState[] = [
  {
    id: 'login--default',
    screen: 'login',
    auth: false,
    open: async (page) => {
      await page.goto('/login');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    },
  },
  {
    id: 'login--error',
    screen: 'login',
    auth: false,
    open: async (page) => {
      await page.goto('/login');
      await page.getByLabel('Email').fill('nobody@test.insmart.ai');
      await page.getByLabel('Password').fill('wrong');
      await page.getByRole('button', { name: /sign in|log in|continue/i }).click();
      await expect(page.getByRole('alert').first()).toBeVisible();
    },
  },
  {
    id: 'inbox--loaded',
    screen: 'inbox',
    auth: true,
    open: async (page) => {
      await page.goto('/inbox');
      await expect(
        page
          .getByRole('region', { name: /Offers/ })
          .getByRole('article')
          .first(),
      ).toBeVisible();
      await expect(
        page
          .getByRole('region', { name: /Active/ })
          .getByRole('article')
          .first(),
      ).toBeVisible();
    },
  },
  {
    id: 'inbox--offline',
    screen: 'inbox',
    auth: true,
    open: async (page) => {
      await page.goto('/inbox');
      await expect(page.getByRole('region', { name: /Offers/ })).toBeVisible();
      await page.context().setOffline(true);
      await expect(page.getByTestId('offline-banner')).toContainText("You're offline");
    },
  },
  {
    id: 'detail--offer',
    screen: 'detail',
    auth: true,
    open: async (page) => {
      await page.goto(await hrefIn(page, /Offers/));
      await expect(page.getByTestId('detail-header')).toBeVisible();
      await expect(page.getByTestId('detail-state')).toContainText('Pending');
    },
  },
  {
    id: 'detail--active',
    screen: 'detail',
    auth: true,
    open: async (page) => {
      await page.goto(await hrefIn(page, /Active/));
      await expect(page.getByTestId('detail-header')).toBeVisible();
    },
  },
  {
    id: 'detail--decline-dialog',
    screen: 'detail',
    auth: true,
    open: async (page) => {
      await page.goto(await hrefIn(page, /Offers/));
      await page.getByTestId('detail-decline').click();
      await expect(page.getByTestId('decline-skip')).toBeVisible();
    },
  },
  {
    id: 'detail--gone',
    screen: 'detail',
    auth: true,
    open: async (page) => {
      await page.goto(FOREIGN_JOB);
      await expect(page.getByTestId('detail-gone')).toBeVisible();
    },
  },
  {
    id: 'completion--form',
    screen: 'completion',
    auth: true,
    open: async (page) => {
      const href = await hrefIn(page, /Active/);
      await page.goto(`${href}/complete`);
      await expect(page.getByTestId('completion-form')).toBeVisible();
    },
  },
  {
    id: 'account--default',
    screen: 'account',
    auth: true,
    open: async (page) => {
      await page.goto('/account');
      await expect(page.getByTestId('account-name')).not.toBeEmpty();
    },
  },
  {
    id: 'account--signout-confirm',
    screen: 'account',
    auth: true,
    open: async (page) => {
      await page.goto('/account');
      await expect(page.getByTestId('account-name')).not.toBeEmpty();
      await page.getByTestId('action-primary').click();
      await expect(page.getByTestId('signout-cancel')).toBeVisible();
    },
  },
];

/** Open a state with a fresh sign-in where it needs one. */
export async function openState(page: Page, s: ScreenState) {
  if (s.auth) await signIn(page);
  await s.open(page);
}
