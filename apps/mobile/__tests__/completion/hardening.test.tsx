/** M5-T9 review fixes: failed/queued states, photo permission/limit, one banner, announcements. */
import { createFakeClock } from '@insmartfix/core/testing';
import { WO } from '@insmartfix/contracts/mocks';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { AccessibilityInfo, Linking } from 'react-native';
import { appRoutes } from '../helpers/router';
import {
  createTestServices,
  type TestServiceOptions,
  type TestServices,
} from '../helpers/services';
import { seedSession } from '../helpers/session';

jest.setTimeout(30000);

const wo = (t: TestServices) => t.mock.db.workorders.find((w) => w.wo_id === WO.arrived)!;
const type = (id: string, text: string) => fireEvent.changeText(screen.getByTestId(id), text);
async function openForm(opts: TestServiceOptions = {}) {
  const t = createTestServices(opts);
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

describe('submit states (M5-T9 review)', () => {
  it('a failed submit keeps the form, the Submit bar and the entry; Submit acts as Retry', async () => {
    const t = await openForm();
    await fillValid();
    t.mock.scenarios.failNext(503, 1, { path: '/complete' });
    await submit();
    await screen.findByTestId('complete-failed');
    expect(screen.getByTestId('completion-form')).toBeOnTheScreen();
    expect(screen.getByTestId('labor-hours').props.value).toBe('1.5');
    expect(screen.getByTestId('primary-action')).toBeOnTheScreen();
    await submit(); // the same primary retries
    expect(await screen.findByTestId('complete-success')).toBeOnTheScreen();
  });

  it('M1: a lost response then a second Submit creates exactly one completion (same key)', async () => {
    let lost = false;
    const t = await openForm({
      wrapFetch: (inner) => async (req) => {
        const res = await inner(req);
        if (!lost && new URL(req.url).pathname.endsWith('/complete')) {
          lost = true;
          throw new TypeError('network lost after the server answered');
        }
        return res;
      },
    });
    await fillValid();
    await submit();
    await screen.findByTestId('complete-failed');
    expect(wo(t).completion).not.toBeNull(); // the server did record it
    await submit(); // second tap: must replay, not create a second completion or a 409
    expect(await screen.findByTestId('complete-success')).toBeOnTheScreen();
    expect(t.mock.db.workorders.filter((w) => w.completion)).toHaveLength(1);
  });

  it('queued: one banner (not two), with Retry now and Back to Inbox', async () => {
    const t = await openForm();
    await fillValid();
    t.connectivity.set(false);
    await submit();
    await screen.findByTestId('complete-queued');
    expect(screen.queryByText(/You're offline\. Your entries/)).toBeNull();
    expect(screen.getByTestId('complete-queued-retry')).toBeOnTheScreen();
    expect(screen.getByTestId('complete-queued-inbox')).toBeOnTheScreen();
    expect(screen.getByTestId('completion-form')).toBeOnTheScreen();
  });

  it('success is announced and there is no timed redirect', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    announce.mockClear();
    const clock = createFakeClock(Date.now());
    await openForm({ deviceClock: clock });
    await fillValid();
    await submit();
    await screen.findByTestId('complete-success');
    expect(announce).toHaveBeenCalledWith(expect.stringMatching(/^Logged\. This updates/));
    await act(async () => {
      await clock.advance(60_000);
    });
    expect(screen.getByTestId('complete-success')).toBeOnTheScreen(); // no timed redirect
  });
});

describe('photos (M5-T9 review)', () => {
  it('permission denied: neutral copy and an Open Settings button', async () => {
    const t = await openForm();
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    t.services.photos.pick = async () => 'denied';
    await fireEvent.press(screen.getByTestId('photo-camera'));
    expect(
      await screen.findByText('Camera access is off. Turn it on in Settings.'),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('photo-open-settings'));
    expect(open).toHaveBeenCalled();
    expect(screen.queryByTestId('photo-0')).toBeNull();
  });

  it('at four photos the add buttons give way to the limit message', async () => {
    const t = await openForm();
    for (let i = 0; i < 4; i += 1) {
      t.photos.next.push({ width: 800, height: 600 });
      await fireEvent.press(screen.getByTestId('photo-library'));
      await screen.findByTestId(`photo-${i}`);
    }
    expect(screen.getByTestId('photo-limit')).toHaveTextContent(
      '4 of 4 photos. Remove one to add another.',
    );
    expect(screen.queryByTestId('photo-library')).toBeNull();
  });

  it('thumbnails have a descriptive alt text', async () => {
    const t = await openForm();
    t.photos.next.push({ width: 800, height: 600 });
    await fireEvent.press(screen.getByTestId('photo-library'));
    await screen.findByTestId('photo-0');
    expect(screen.getByLabelText('Photo 1 of 1, taken for RTU-04')).toBeOnTheScreen();
  });

  it('a photo file is deleted once it has been uploaded', async () => {
    const t = await openForm();
    await fillValid();
    t.photos.next.push({ width: 800, height: 600 });
    await fireEvent.press(screen.getByTestId('photo-library'));
    await screen.findByTestId('photo-0');
    await waitFor(() => expect(wo(t).photos).toHaveLength(1)); // uploaded ahead of the submit
    await waitFor(() => expect(t.photos.files.size).toBe(0)); // and the local copy removed
    await submit();
    await screen.findByTestId('complete-success');
  });

  it('an offline Retry lands back in queued, not in "Couldn\'t submit"', async () => {
    const t = await openForm();
    await fillValid();
    t.connectivity.set(false);
    await submit();
    await screen.findByTestId('complete-queued');
    await fireEvent.press(screen.getByTestId('complete-queued-retry'));
    await screen.findByTestId('complete-queued');
    expect(screen.queryByTestId('complete-failed')).toBeNull();
    expect(screen.getByTestId('primary-action')).toHaveAccessibleName('Retry submit');
  });
});
