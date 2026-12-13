import { expect, test } from '@playwright/test';
import { assertOneKey, fillValid, openForm, scriptCompletion, signIn } from './support';

// M6-T1 (web half), nightly only (@resilience). NFR-5, FR-7.2, FR-7.3, FR-7.7.
// The one invariant: a completion the contractor entered is never lost, and is sent exactly once.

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
    const sent = await scriptCompletion(page, ['timeout', 'ok']);
    await fillValid(page);
    await page.getByTestId('action-primary').click();
    // A timeout is not data loss: the report is saved and Retry is offered.
    const failed = page.getByTestId('completion-failed');
    await expect(failed).toBeVisible();
    await expect(page.getByTestId('labor-hours')).toHaveValue('1.5');
    await failed.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('completion-success')).toBeVisible();
    expect(sent.calls).toBe(2);
    assertOneKey(sent.keys);
  });

  test('T-COMP-4: repeated 500s never lose the entry; the report is sent once the API recovers', async ({
    page,
  }) => {
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    const sent = await scriptCompletion(page, ['500', '500', 'ok']);
    await fillValid(page);
    await page.getByTestId('action-primary').click();
    const failed = page.getByTestId('completion-failed');
    await expect(failed).toContainText("Couldn't submit — your entry is saved.");
    await failed.getByRole('button', { name: 'Retry' }).click();
    await expect.poll(() => sent.calls).toBe(2);
    await expect(failed).toBeVisible(); // second 500: still saved
    await expect(page.getByTestId('labor-hours')).toHaveValue('1.5');
    await failed.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('completion-success')).toBeVisible();
    expect(sent.calls).toBe(3);
    assertOneKey(sent.keys);
  });

  test('T-COMP-5: offline submit, connection flaps, then one send and one success', async ({
    page,
    context,
  }) => {
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    const sent = await scriptCompletion(page, ['ok']);
    await fillValid(page);
    await context.setOffline(true);
    await page.getByTestId('action-primary').click();
    await expect(page.getByTestId('completion-queued')).toContainText(/Saved/);
    expect(sent.calls).toBe(0);
    // Flap: on, off, on. The queue must not double-send or drop the item.
    await context.setOffline(false);
    await context.setOffline(true);
    await context.setOffline(false);
    await expect(page.getByTestId('completion-success')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(2_000); // a double flush would show up as a second POST
    expect(sent.calls).toBe(1);
  });

  test('T-COMP-5: a report queued offline survives a reload and is sent once', async ({
    page,
    context,
  }) => {
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    const sent = await scriptCompletion(page, ['ok']);
    await fillValid(page);
    await context.setOffline(true);
    await page.getByTestId('action-primary').click();
    await expect(page.getByTestId('completion-queued')).toContainText(/Saved/);
    const url = page.url();
    await context.setOffline(false);
    // Reload before (or while) the flush: the queue lives in storage, not in the page.
    await page.goto(url);
    await expect.poll(() => sent.calls, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
    await page.waitForTimeout(2_000); // let any second flush land
    // The old page's flush may be cut off by the reload and re-sent by the new page: that is one
    // report as long as it is the same request (same key), which is what the server dedupes on.
    assertOneKey(sent.keys);
  });

  test('T-PHOTO-2: a photo added offline is queued and uploaded before the completion is sent', async ({
    page,
    context,
  }) => {
    // TEST_PLAN lists T-PHOTO-2 for D and I; the web client has the same queue, so it runs here too.
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    const order: string[] = [];
    await scriptCompletion(page, ['ok']);
    page.on('request', (r) => {
      if (r.method() !== 'POST') return;
      if (/\/photos$/.test(r.url())) order.push('photo');
      else if (/\/complete$/.test(r.url())) order.push('complete');
    });
    await context.setOffline(true);
    await page
      .getByTestId('photo-input-library')
      .setInputFiles({ name: 'offline.png', mimeType: 'image/png', buffer: PNG });
    // A refused photo shows its reason in `photo-error`: say so instead of timing out on the tile.
    await expect(page.getByTestId('photo-0').or(page.getByTestId('photo-error'))).toBeVisible();
    expect(await page.getByTestId('photo-error').allTextContents(), 'photo refused').toEqual([]);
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

  // OBSERVED LIMITATION (M4-T10, defect #142): the web app has no service worker, so reloading
  // the completion form while offline hits the browser's offline page and the form cannot be
  // reopened until the connection returns. The entry itself is NOT lost (next test). The first test
  // pins today's behaviour so a change in it is noticed; the second is the desired behaviour and
  // stays fixme (visible as skipped in every report) until #142 is resolved.
  test('T-COMP-3: reloading the form while offline shows the browser offline page (limitation #142)', async ({
    page,
    context,
    browserName,
  }) => {
    test.info().annotations.push({ type: 'issue', description: '#142' });
    const form = await openForm(page);
    test.skip(!form.ok, form.reason);
    const url = page.url();
    await fillValid(page);
    await page.getByTestId('save-draft').click();
    await expect(page.getByText('Draft saved on this device.')).toBeVisible();
    await context.setOffline(true);
    try {
      // The engines word the same refusal differently: Chromium ERR_INTERNET_DISCONNECTED,
      // Firefox NS_ERROR_OFFLINE, WebKit "internal error".
      await expect(page.goto(url)).rejects.toThrow(
        /ERR_INTERNET_DISCONNECTED|NS_ERROR_OFFLINE|internal error/i,
      );
      // WebKit keeps the document it had when the navigation fails; the others show an error page.
      if (browserName !== 'webkit')
        await expect(page.getByTestId('completion-form')).toHaveCount(0);
    } finally {
      await context.setOffline(false);
    }
  });

  test.fixme('T-COMP-3: the form and its draft reload while offline (needs an offline shell, #142)', async () => {
    // Desired behaviour once a service worker ships: setOffline(true); reload; the form shows and
    // the notes field holds the saved draft.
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
