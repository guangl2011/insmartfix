import { expect, type Page, type TestInfo } from '@playwright/test';

import { loginViaApi } from '../login-throttle';
import { activeJobLinks } from '../session';

/** Shared helpers for the resilience suite (M6-T1, web half). Not a spec file. */
export const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
export const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';

/** NFR-5 / FR-2.5: a stale inbox heals within one refresh interval (20 s) once the API is back. */
export const SELF_HEAL_MS = 20_000;
/** Runner slack added to the 20 s interval for the browser round trip (asserted bound: 22 s). */
export const HEAL_JITTER_MS = 2_000;

export async function signIn(page: Page): Promise<void> {
  await page.goto('/login');
  const res = await loginViaApi(page, EMAIL, PASSWORD);
  expect(res.status()).toBe(200);
}

/** Opens the completion form of the first active job; returns false (caller skips) when none. */
export async function openForm(page: Page): Promise<{ ok: boolean; reason: string }> {
  await page.goto('/inbox');
  const active = await activeJobLinks(page);
  if ((await active.count()) === 0) return { ok: false, reason: 'no active job in this run' };
  const href = await active.first().getAttribute('href');
  await page.goto(`${href}/complete`);
  if (!/\/complete$/.test(page.url())) return { ok: false, reason: 'job is not in progress' };
  await expect(page.getByTestId('completion-form')).toBeVisible();
  return { ok: true, reason: '' };
}

export async function fillValid(page: Page, note = `resilience ${Date.now()}`): Promise<string> {
  // Scoped to the code list: while the catalog loads, the first radio on the page is the
  // "matched" one, and a click on it picks no code.
  await page.getByRole('radiogroup', { name: 'Failure code' }).getByRole('radio').first().click();
  await page.getByTestId('matched-yes').click();
  await page.getByTestId('labor-hours').fill('1.5');
  await page.getByTestId('notes').fill(note);
  return note;
}

export const serverError = {
  status: 500,
  contentType: 'application/json',
  body: JSON.stringify({
    error: { code: 'INTERNAL', message: 'injected' },
    server_time: '2026-01-01T00:00:00Z',
  }),
};

/** Records a measured value in the report so the nightly evidence shows the number, not just pass. */
export function record(info: TestInfo, name: string, value: string | number): void {
  info.annotations.push({ type: name, description: String(value) });
}

const MISSING_KEY = '<missing>';

export type Fault = 'timeout' | '500' | 'ok';

/**
 * Answers the completion POST from a script of faults (the last entry repeats), recording every
 * attempt and its Idempotency-Key. The terminal answer is a stubbed success, so the suite proves
 * the client's queue behaviour without completing the job (photo uploads, in the T-PHOTO-2 test,
 * still reach the real API); the real server's once-only recording
 * is covered by the plain T-COMP-5 run in e2e/completion.spec.ts.
 */
export async function scriptCompletion(page: Page, script: Fault[]) {
  const seen = { calls: 0, keys: [] as string[] };
  await page.route('**/api/v1/workorders/*/complete', async (route) => {
    const fault = script[Math.min(seen.calls, script.length - 1)]!;
    seen.calls += 1;
    // A missing key is recorded as a marker that assertOneKey rejects (never equal to itself as '').
    seen.keys.push(route.request().headers()['idempotency-key'] ?? MISSING_KEY);
    if (fault === 'timeout') return route.abort('timedout');
    if (fault === '500') return route.fulfill(serverError);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ calibration_label: 'ok', record_updated: true }),
    });
  });
  return seen;
}

/** Every attempt carried the same, present Idempotency-Key (FR-7.3: a retry is the same request). */
export function assertOneKey(keys: string[]): void {
  expect(keys, 'completion POST without an Idempotency-Key').not.toContain(MISSING_KEY);
  expect(new Set(keys).size).toBe(1);
}

/** Waits for the inbox to render its first cards; false when it is genuinely empty (skip then). */
export async function hasCards(page: Page): Promise<boolean> {
  return page
    .getByRole('article')
    .first()
    .waitFor({ timeout: 4_000 })
    .then(
      () => true,
      () => false,
    );
}
