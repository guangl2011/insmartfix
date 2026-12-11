import { expect, test } from '@playwright/test';
import { seriousViolations } from './axe';

// M4-T10. The completion request is answered by the test (page.route), so the shared mock job
// stays open for the other specs. Skips when no job is in progress in this run.
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';
const COMPLETE = '**/api/v1/workorders/*/complete';

test.describe('Submit and the offline queue', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    const res = await page.request.post('/api/auth/login', {
      data: { email: EMAIL, password: PASSWORD },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(res.status()).toBe(200);
  });

  async function openForm(page: import('@playwright/test').Page) {
    await page.goto('/inbox');
    const active = page.getByRole('region', { name: /Active/ }).getByRole('link');
    test.skip((await active.count()) === 0, 'no active job in this run');
    const href = await active.first().getAttribute('href');
    await page.goto(`${href}/complete`);
    test.skip(!/\/complete$/.test(page.url()), 'job is not in progress in this run');
    await expect(page.getByTestId('completion-form')).toBeVisible();
    await page.getByRole('radio').filter({ hasText: /./ }).first().click(); // first failure code
    await page.getByTestId('matched-yes').click();
    await page.getByTestId('labor-hours').fill('1.5');
  }

  test('T-COMP-4, T-COMP-7: a failed submit keeps the form, Retry succeeds, then the success copy', async ({
    page,
  }) => {
    let n = 0;
    await page.route(COMPLETE, (route) =>
      ++n === 1
        ? route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'x' } } })
        : route.fulfill({
            status: 200,
            json: {
              server_time: new Date().toISOString(),
              calibration_label: 'ok',
              record_updated: true,
            },
          }),
    );
    await openForm(page);
    await page.getByTestId('action-primary').click();
    await expect(page.getByTestId('complete-failed')).toBeVisible();
    await expect(page.getByTestId('completion-form')).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await page.getByTestId('action-primary').click();
    await expect(page.getByTestId('complete-success')).toContainText('Logged.');
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('T-COMP-5: submitted offline it is queued, then sent once when back online', async ({
    page,
    context,
  }) => {
    let sent = 0;
    await page.route(COMPLETE, (route) => {
      sent++;
      return route.fulfill({
        status: 200,
        json: {
          server_time: new Date().toISOString(),
          calibration_label: 'ok',
          record_updated: true,
        },
      });
    });
    await openForm(page);
    await context.setOffline(true);
    await page.getByTestId('action-primary').click();
    await expect(page.getByTestId('complete-queued')).toContainText("We'll send it");
    await context.setOffline(false);
    await expect(page.getByTestId('complete-success')).toBeVisible();
    expect(sent).toBe(1);
  });
});
