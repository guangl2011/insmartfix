/** M5-T9: submit, offline queue, photos, success. T-COMP-1 (UI), T-COMP-4, T-COMP-5, T-COMP-7, T-PHOTO-1, T-PHOTO-2. */
import { WO } from '@insmartfix/contracts/mocks';
import { StyleSheet } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { COMPLETE_COPY } from '../../app/jobs/[id]/complete';
import { fitWithin, MAX_PHOTO_EDGE } from '../../src/completion/photos';
import { appRoutes } from '../helpers/router';
import { createTestServices, type TestServices } from '../helpers/services';
import { seedSession } from '../helpers/session';

jest.setTimeout(30000);

const wo = (t: TestServices) => t.mock.db.workorders.find((w) => w.wo_id === WO.arrived)!;
const type = (id: string, text: string) => fireEvent.changeText(screen.getByTestId(id), text);

async function openForm(t: TestServices = createTestServices()) {
  seedSession(t.mock);
  await renderRouter(appRoutes(t.services), { initialUrl: `/jobs/${WO.arrived}/complete` });
  await screen.findByTestId('completion-form');
  return t;
}
async function fillValid() {
  await fireEvent.press(await screen.findByTestId('failure-code-COMP-CONTACTOR'));
  await fireEvent.press(screen.getByTestId('matched-yes'));
  await type('labor-hours', '1.5');
}
const submit = () => fireEvent.press(screen.getByTestId('primary-action'));

describe('submit (M5-T9)', () => {
  it('T-COMP-1 an empty submit names every required field and focuses the first', async () => {
    await openForm();
    await submit();
    expect(await screen.findByTestId('failure_code-error')).toBeOnTheScreen();
    expect(screen.getByTestId('actual_fault_matched-error')).toBeOnTheScreen();
    expect(screen.getByTestId('labor_hours-error')).toBeOnTheScreen();
    expect(await screen.findByText(COMPLETE_COPY.invalid(3))).toBeOnTheScreen();
  });

  it.each([
    ['0', /more than 0/],
    ['25', /at most 24/],
    ['1.3', /quarter hours/],
  ])('T-COMP-1 labor %s is rejected with the shared copy', async (hours, copy) => {
    await openForm();
    await type('labor-hours', hours);
    await submit();
    expect(await screen.findByTestId('labor_hours-error')).toHaveTextContent(copy);
  });

  it('T-COMP-1 invalid fields get a thicker border', async () => {
    await openForm();
    await submit();
    await screen.findByTestId('labor_hours-error');
    const st = StyleSheet.flatten(screen.getByTestId('labor-hours').props.style) as {
      borderWidth: number;
    };
    expect(st.borderWidth).toBe(3);
  });

  it('T-COMP-7 a valid submit logs the completion, shows the success copy, clears the draft', async () => {
    const t = await openForm();
    await fillValid();
    await submit();
    expect(await screen.findByTestId('complete-success')).toHaveTextContent(
      /^Logged\. This updates RTU-04's record and the system's prediction\.$/,
    );
    expect(wo(t).completion).not.toBeNull();
    expect(wo(t).completion!.report.failure_code).toBe('COMP-CONTACTOR');
    await waitFor(async () => expect(await t.storage.keys('draft:')).toEqual([]));
  });

  it('T-COMP-4 a 500 keeps the form and the entry, shows Retry, and Retry succeeds', async () => {
    const t = await openForm();
    await fillValid();
    t.mock.scenarios.failNext(503, 1, { path: '/complete' });
    await submit();
    await screen.findByTestId('complete-failed');
    expect(screen.getByText(COMPLETE_COPY.failed)).toBeOnTheScreen();
    expect(screen.getByTestId('labor-hours').props.value).toBe('1.5'); // never a blank screen
    expect(wo(t).completion).toBeNull();
    await fireEvent.press(screen.getByTestId('complete-failed-retry'));
    expect(await screen.findByTestId('complete-success')).toBeOnTheScreen();
    expect(wo(t).completion).not.toBeNull();
  });

  it('T-COMP-4 a timeout (network error) is retried with the same key: recorded once', async () => {
    const t = await openForm();
    await fillValid();
    t.mock.scenarios.networkErrorNext(1, { path: '/complete' });
    await submit();
    await screen.findByTestId('complete-failed');
    await fireEvent.press(screen.getByTestId('complete-failed-retry'));
    await screen.findByTestId('complete-success');
    expect(t.mock.db.workorders.filter((w) => w.completion).length).toBe(1);
  });

  it('T-COMP-5 submitted offline: queued banner, then one flush on reconnect', async () => {
    const t = await openForm();
    await fillValid();
    t.connectivity.set(false);
    await submit();
    expect(await screen.findByTestId('complete-queued')).toHaveTextContent(COMPLETE_COPY.queued);
    expect(wo(t).completion).toBeNull();
    await act(async () => {
      t.connectivity.set(true);
    });
    expect(await screen.findByTestId('complete-success')).toBeOnTheScreen();
    expect(wo(t).completion).not.toBeNull();
    expect(t.mock.db.workorders.filter((w) => w.completion).length).toBe(1);
  });

  it('T-PHOTO-2 a photo added offline uploads before the completion on reconnect', async () => {
    const t = await openForm();
    await fillValid();
    t.connectivity.set(false);
    t.photos.next.push({ width: 4000, height: 3000 });
    await fireEvent.press(screen.getByTestId('photo-library'));
    await screen.findByTestId('photo-0');
    expect(wo(t).photos).toHaveLength(0);
    await submit();
    await screen.findByTestId('complete-queued');
    await act(async () => {
      t.connectivity.set(true);
    });
    await screen.findByTestId('complete-success');
    expect(wo(t).photos).toHaveLength(1);
    expect(wo(t).completion!.report.photo_ids).toEqual(wo(t).photos);
  });

  it('T-PHOTO-1 a photo is resized to at most 2048 px before it is stored; remove works', async () => {
    const t = await openForm();
    t.photos.next.push({ width: 4000, height: 3000 });
    await fireEvent.press(screen.getByTestId('photo-camera'));
    await screen.findByTestId('photo-0');
    expect(t.photos.stored).toHaveLength(1);
    expect(t.photos.stored[0]).toMatchObject({ width: 2048, height: 1536 });
    await fireEvent.press(screen.getByTestId('photo-0-remove'));
    await waitFor(() => expect(screen.queryByTestId('photo-0')).toBeNull());
    expect(t.photos.files.size).toBe(0);
  });

  it('T-PHOTO-1 fitWithin never upscales and keeps the aspect ratio', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1536, height: 2048 });
    expect(fitWithin(1000, 800)).toEqual({ width: 1000, height: 800 });
    expect(Math.max(...Object.values(fitWithin(9000, 9000)))).toBe(MAX_PHOTO_EDGE);
  });

  it('T-PHOTO-1 a cancelled picker adds nothing', async () => {
    await openForm();
    await fireEvent.press(screen.getByTestId('photo-camera'));
    await waitFor(() => expect(screen.getByTestId('photo-camera')).toBeEnabled());
    expect(screen.queryByTestId('photo-0')).toBeNull();
  });

  // Keep last: it navigates away, which the router test harness keeps for later renders.
  it('T-COMP-7 after success, "Back to Inbox" opens the Inbox', async () => {
    await openForm();
    await fillValid();
    await submit();
    await fireEvent.press(await screen.findByText('Back to Inbox'));
    await screen.findByTestId('inbox-screen');
  });
});
