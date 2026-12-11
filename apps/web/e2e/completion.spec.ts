import { expect, test, type Page } from '@playwright/test';
import { seriousViolations } from './axe';

// M4-T9 (T-COMP-3 on web), M4-T10 (T-COMP-4, T-COMP-5, T-COMP-7, T-PHOTO-1 on web). Opens the completion form of any accepted or in-progress job and skips when none is left.
const EMAIL = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const PASSWORD = process.env.SEED_PASSWORD ?? 'any-password';

/** Opens the form of the first active job that is in progress; skips the test when none is. */
async function openForm(page: Page, skip: (c: boolean, m: string) => void) {
  await page.goto('/inbox');
  const active = page.getByRole('region', { name: /Active/ }).getByRole('link');
  skip((await active.count()) === 0, 'no active job in this run');
  const href = await active.first().getAttribute('href');
  await page.goto(`${href}/complete`);
  skip(!/\/complete$/.test(page.url()), 'job is not in progress in this run');
  await expect(page.getByTestId('completion-form')).toBeVisible();
}

async function fillValid(page: Page) {
  await page.getByRole('radio').first().click(); // a failure code (the predicted one is first)
  await page.getByTestId('matched-yes').click();
  await page.getByTestId('labor-hours').fill('1.5');
  await page.getByTestId('notes').fill(`e2e ${Date.now()}`);
}

// 1x1 transparent PNG: small, but a real image the canvas can decode and re-encode as JPEG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

test.describe('Completion form', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    const res = await page.request.post('/api/auth/login', {
      data: { email: EMAIL, password: PASSWORD },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(res.status()).toBe(200);
  });

  test('T-COMP-3: fill the form, reload, and the draft is restored', async ({ page }) => {
    await page.goto('/inbox');
    const active = page.getByRole('region', { name: /Active/ }).getByRole('link');
    test.skip((await active.count()) === 0, 'no active job in this run');
    const href = await active.first().getAttribute('href');
    await page.goto(`${href}/complete`);
    test.skip(!/\/complete$/.test(page.url()), 'job is not in progress in this run');

    await expect(page.getByTestId('completion-form')).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    const note = `e2e note ${Date.now()}`;
    await page.getByTestId('notes').fill(note);
    await page.getByTestId('save-draft').click();
    await expect(page.getByText('Draft saved on this device.')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('notes')).toHaveValue(note);
    await expect(page.getByTestId('draft-restored')).toContainText('Restored your draft.');
    expect(await seriousViolations(page)).toEqual([]);
  });
  test('T-COMP-4: a 500 keeps the form and message + Retry succeeds', async ({ page }) => {
    await openForm(page, (c, m) => test.skip(c, m));
    let calls = 0;
    const keys: string[] = [];
    await page.route('**/api/v1/workorders/*/complete', async (route) => {
      calls += 1;
      keys.push(route.request().headers()['idempotency-key'] ?? '');
      if (calls === 1) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { code: 'INTERNAL', message: 'x' },
            server_time: new Date().toISOString(),
          }),
        });
      } else await route.continue();
    });
    await fillValid(page);
    await page.getByTestId('action-primary').click();
    await expect(page.getByTestId('completion-failed')).toContainText(
      "Couldn't submit — your entry is saved.",
    );
    await expect(page.getByTestId('labor-hours')).toHaveValue('1.5');
    expect(await seriousViolations(page)).toEqual([]);
    await page.getByTestId('completion-failed').getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('completion-success')).toBeVisible();
    expect(calls).toBe(2);
    expect(keys[1]).toBe(keys[0]);
  });

  test('T-COMP-5, T-COMP-7: offline submit is queued, sent once on reconnect, then success and Inbox', async ({
    page,
    context,
  }) => {
    await openForm(page, (c, m) => test.skip(c, m));
    let sent = 0;
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/workorders\/[^/]+\/complete$/.test(r.url())) sent += 1;
    });
    await fillValid(page);
    await context.setOffline(true);
    await page.getByTestId('action-primary').click();
    await expect(page.getByTestId('completion-queued')).toContainText(
      "Saved — will submit when you're back online.",
    );
    expect(await seriousViolations(page)).toEqual([]);
    expect(sent).toBe(0);
    await context.setOffline(false);
    await expect(page.getByTestId('completion-success')).toContainText(
      /^Logged\. This updates .+'s record and the system's prediction\.$/,
    );
    expect(sent).toBe(1);
    expect(await seriousViolations(page)).toEqual([]);
    await page.getByTestId('action-primary').click();
    await expect(page).toHaveURL(/\/inbox$/);
  });

  test('T-PHOTO-1: a photo is added, previewed, uploaded on its own and removable; limit is 4', async ({
    page,
  }) => {
    await openForm(page, (c, m) => test.skip(c, m));
    const uploads: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/photos$/.test(r.url())) uploads.push(r.url());
    });
    for (let i = 0; i < 4; i++) {
      await page
        .getByTestId('photo-input-library')
        .setInputFiles({ name: `p${i}.png`, mimeType: 'image/png', buffer: PNG });
      await expect(page.getByTestId(`photo-${i}`)).toBeVisible();
    }
    await expect(page.getByTestId('photo-count')).toContainText(
      '4 of 4 photos. Remove one to add another.',
    );
    await expect(page.getByTestId('photo-choose')).toHaveCount(0);
    await expect.poll(() => uploads.length).toBe(4);
    expect(await seriousViolations(page)).toEqual([]);
    await page.getByTestId('photo-0-remove').click();
    await expect(page.getByTestId('photo-choose')).toBeVisible();
  });
});
