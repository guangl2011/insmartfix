import { expect, test } from '@playwright/test';
import { openState, SCREEN_STATES } from '../screens';

// M6-T2 (web): T-A11Y-2, the countdown, status pills and risk labels are exposed to a screen
// reader in words (not color or glyph alone), read from the accessibility tree (NFR-3).
const state = (id: string) => SCREEN_STATES.find((s) => s.id === id)!;

test.describe('T-A11Y-2: screen-reader labels', () => {
  test('inbox: countdown and risk are spoken, the visual copy is hidden', async ({ page }) => {
    await openState(page, state('inbox--loaded'));
    const offers = page.getByRole('region', { name: /Offers/ }).getByRole('article');
    const first = offers.first();

    // The countdown: a polite live region whose spoken label says how long is left.
    const sla = first.locator('[data-state][aria-live]');
    await expect(sla).toHaveCount(1);
    const spoken = (await sla.locator('.sr-only').textContent())?.trim() ?? '';
    expect(spoken).toMatch(/\d|expir|left|remaining/i);
    // The visual countdown (digits and glyph) is hidden from assistive tech.
    await expect(sla.locator('[aria-hidden="true"]').first()).toBeAttached();

    // The risk pill (on the cards that have a prediction) carries its band in words.
    const risk = page.locator('[data-band]');
    await expect(risk.first()).toBeVisible();
    await expect(risk.first()).toContainText(/(Low|Medium|High|Critical) risk/);
    await expect(risk.first().locator('.sr-only')).toHaveText(/Failure risk/);

    // Every card has an accessible name via the link, never an icon-only control.
    for (const link of await page.getByRole('link').all()) {
      const name = await link.evaluate((el) =>
        (el.getAttribute('aria-label') ?? el.textContent ?? '').trim(),
      );
      expect(name.length, 'a link without an accessible name').toBeGreaterThan(0);
    }
  });

  test('detail: health score, lifecycle and the action buttons are named', async ({ page }) => {
    await openState(page, state('detail--active'));
    await expect(
      page.getByRole('img', { name: /Health score \d+ of 100, \S+/ }).first(),
    ).toBeVisible();
    const tracker = page.locator('[aria-current="step"]');
    await expect(tracker).toHaveCount(1);
    await expect(page.getByTestId('action-primary')).toHaveAccessibleName(/\S/);
    for (const b of await page.getByRole('button').all()) {
      await expect(b).toHaveAccessibleName(/\S/);
    }
  });

  test('detail offer: the decline control names what it declines', async ({ page }) => {
    await openState(page, state('detail--offer'));
    await expect(page.getByRole('button', { name: 'Decline this job' })).toBeVisible();
    await expect(page.locator('[data-state][aria-live]').first()).toBeAttached();
  });

  test('login: fields are labelled and the error is an alert', async ({ page }) => {
    await openState(page, state('login--error'));
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible();
    await expect(page.getByRole('alert').first()).toContainText(/incorrect/);
    await expect(page.getByLabel('Email')).toHaveAttribute('aria-invalid', 'true');
  });
});
