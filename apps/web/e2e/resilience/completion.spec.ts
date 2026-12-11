import { expect, test } from '@playwright/test';
import { countCompletionPosts, fillValid, openForm, serverError, signIn } from './support';

// M6-T1 (web half), nightly only (@resilience). NFR-5, FR-7.2, FR-7.3, FR-7.7.
// The one invariant: a completion the contractor entered is never lost, and is sent exactly once.
const COMPLETE = '**/api/v1/workorders/*/complete';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

test.describe('Completion resilience @resilience', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('T-COMP-3: the draft survives the tab being closed and reopened', async ({
    page,
    context,
  }) => {
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    const url = page.url();
    const note = await fillValid(page);
    await page.getByTestId('save-draft').click();
    await expect(page.getByText('Draft saved on this device.')).toBeVisible();
    await page.close(); // web analogue of kill: the page and its in-memory state are gone

    const again = await context.newPage();
    await again.goto(url);
    await expect(again.getByTestId('notes')).toHaveValue(note);
    await expect(again.getByTestId('labor-hours')).toHaveValue('1.5');
    await expect(again.getByText('Restored your draft.')).toBeVisible();
  });

  test('T-COMP-4: a submit that times out keeps the entry; Retry succeeds with the same key', async ({
    page,
  }) => {
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    const posts = countCompletionPosts(page);
    let first = true;
    await page.route(COMPLETE, async (route) => {
      if (first) {
        first = false;
        await route.abort('timedout');
      } else await route.continue();
    });
    await fillValid(page);
    await page.getByTestId('action-primary').click();
    // A timeout is not data loss: the report is saved, whether shown as queued or failed.
    await expect(
      page.getByTestId('completion-queued').or(page.getByTestId('completion-failed')),
    ).toBeVisible();
    await expect(page.getByTestId('labor-hours')).toHaveValue('1.5');
    const retry = page
      .getByTestId('completion-failed')
      .getByRole('button', { name: 'Retry' })
      .or(page.getByTestId('completion-queued-retry'));
    if (await retry.count()) await retry.first().click();
    await expect(page.getByTestId('completion-success')).toBeVisible({ timeout: 30_000 });
    expect(new Set(posts.keys).size).toBe(1); // every attempt carried the one Idempotency-Key
  });

  test('T-COMP-4: repeated 500s never lose the entry; the report is sent once the API recovers', async ({
    page,
  }) => {
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    let failures = 0;
    await page.route(COMPLETE, async (route) => {
      if (failures < 2) {
        failures += 1;
        await route.fulfill(serverError);
      } else await route.continue();
    });
    await fillValid(page);
    await page.getByTestId('action-primary').click();
    const failed = page.getByTestId('completion-failed');
    await expect(failed).toContainText("Couldn't submit — your entry is saved.");
    await failed.getByRole('button', { name: 'Retry' }).click();
    await expect(failed).toBeVisible(); // second 500: still saved
    await expect(page.getByTestId('labor-hours')).toHaveValue('1.5');
    await failed.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('completion-success')).toBeVisible();
    expect(failures).toBe(2);
  });

  test('T-COMP-5: offline submit, connection flaps, then one send and one success', async ({
    page,
    context,
  }) => {
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    const posts = countCompletionPosts(page);
    await fillValid(page);
    await context.setOffline(true);
    await page.getByTestId('action-primary').click();
    await expect(page.getByTestId('completion-queued')).toBeVisible();
    // Flap: on, off, on. The queue must not double-send or drop the item.
    await context.setOffline(false);
    await context.setOffline(true);
    await context.setOffline(false);
    await expect(page.getByTestId('completion-success')).toBeVisible({ timeout: 30_000 });
    expect(new Set(posts.keys.filter(Boolean)).size).toBe(1);
    // A second success of the same report would be a duplicate calibration (FR-7.3, T-COMP-5).
    await page.waitForTimeout(2_000);
    await expect(page.getByTestId('completion-conflict')).toHaveCount(0);
  });

  test('T-COMP-5: a report queued offline survives a reload once the connection is back', async ({
    page,
    context,
  }) => {
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    const posts = countCompletionPosts(page);
    await fillValid(page);
    await context.setOffline(true);
    await page.getByTestId('action-primary').click();
    await expect(page.getByTestId('completion-queued')).toBeVisible();
    const url = page.url();
    await context.setOffline(false);
    // Reload before (or while) the flush: the queue lives in storage, not in the page.
    await page.goto(url);
    await expect.poll(() => posts.n, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
    await page.waitForTimeout(2_000); // a double flush would show up as a second POST
    // One report, one key, however many times the page reloaded around the flush.
    expect(new Set(posts.keys.filter(Boolean)).size).toBe(1);
    expect(posts.n).toBe(1);
  });

  test('T-PHOTO-2: a photo added offline is queued and uploaded before the completion is sent', async ({
    page,
    context,
  }) => {
    // TEST_PLAN lists T-PHOTO-2 for D and I; the web client has the same queue, so it runs here too.
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    const order: string[] = [];
    page.on('request', (r) => {
      if (r.method() !== 'POST') return;
      if (/\/photos$/.test(r.url())) order.push('photo');
      else if (/\/complete$/.test(r.url())) order.push('complete');
    });
    await context.setOffline(true);
    await page
      .getByTestId('photo-input-library')
      .setInputFiles({ name: 'offline.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByTestId('photo-0')).toBeVisible();
    await fillValid(page);
    await page.getByTestId('action-primary').click();
    await expect(page.getByTestId('completion-queued')).toBeVisible();
    expect(order).toEqual([]); // nothing escaped while offline
    await context.setOffline(false);
    await expect(page.getByTestId('completion-success')).toBeVisible({ timeout: 30_000 });
    const firstComplete = order.indexOf('complete');
    expect(order.indexOf('photo')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('photo')).toBeLessThan(firstComplete);
  });

  // OBSERVED LIMITATION (M4-T10, tracked as a defect for triage): the web app has no service
  // worker, so reloading the completion form while offline hits the browser's offline page and the
  // form cannot be reopened until the connection returns. The entry itself is NOT lost (it is in
  // local storage and is restored on the first load after reconnecting; asserted below). This test
  // is expected to fail today; `test.fail()` keeps the nightly honest and flips to a hard failure
  // (unexpected pass) the day an offline shell ships, at which point remove `test.fail()`.
  test('T-COMP-3: reloading the form while offline (KNOWN LIMITATION: no service worker)', async ({
    page,
    context,
  }) => {
    test.fail(
      true,
      'No service worker: an offline reload shows the browser offline page (M4-T10).',
    );
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    const url = page.url();
    const note = await fillValid(page);
    await page.getByTestId('save-draft').click();
    await expect(page.getByText('Draft saved on this device.')).toBeVisible();

    await context.setOffline(true);
    await page.goto(url).catch(() => {}); // net::ERR_INTERNET_DISCONNECTED
    // Desired behaviour: the form (and the draft) is still reachable offline.
    await expect(page.getByTestId('notes')).toHaveValue(note, { timeout: 5_000 });
  });

  test('T-COMP-3: the draft saved before an offline reload is restored on the first load after reconnecting', async ({
    page,
    context,
  }) => {
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    const url = page.url();
    const note = await fillValid(page);
    await page.getByTestId('save-draft').click();
    await expect(page.getByText('Draft saved on this device.')).toBeVisible();
    await context.setOffline(true);
    await page.goto(url).catch(() => {});
    await context.setOffline(false);
    await page.goto(url);
    await expect(page.getByTestId('notes')).toHaveValue(note);
    await expect(page.getByText('Restored your draft.')).toBeVisible();
  });
});
