/** M5-T9 review fixes: failed/queued states, photo permission/limit, one banner, announcements. */
import { WO } from '@insmartfix/contracts/mocks';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Linking } from 'react-native';
import { COMPLETE_COPY } from '../../app/jobs/[id]/complete';
import { appRoutes } from '../helpers/router';
import {
  createTestServices,
  type TestServiceOptions,
  type TestServices,
} from '../helpers/services';
import { seedSession } from '../helpers/session';

jest.setTimeout(30000);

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

describe('photo cleanup (M5-T9)', () => {
  it('removing a photo drops its queued upload so it cannot block the completion', async () => {
    const t = await openForm();
    await fillValid();
    t.connectivity.set(false);
    t.photos.next.push({ width: 800, height: 600 });
    await fireEvent.press(screen.getByTestId('photo-library'));
    await screen.findByTestId('photo-0');
    const queued = async () =>
      (await t.storage.keys('queue:')).length
        ? await t.storage.get((await t.storage.keys('queue:'))[0]!)
        : '';
    await waitFor(async () => expect(await queued()).toMatch(/photo_upload/));
    await fireEvent.press(screen.getByTestId('photo-0-remove'));
    await waitFor(async () => expect(await queued()).not.toMatch(/photo_upload/));
    await waitFor(() => expect(screen.queryByTestId('photo-0')).toBeNull());
    await submit();
    await screen.findByTestId('complete-queued', {}, { timeout: 10000 });
    await act(async () => {
      t.connectivity.set(true);
    });
    expect(await screen.findByTestId('complete-success')).toBeOnTheScreen();
  });

  it('Open Settings failing shows a toast instead of an unhandled rejection', async () => {
    const t = await openForm();
    jest.spyOn(Linking, 'openSettings').mockRejectedValueOnce(new Error('no'));
    t.services.photos.pick = async () => 'denied';
    await fireEvent.press(screen.getByTestId('photo-camera'));
    await fireEvent.press(await screen.findByTestId('photo-open-settings'));
    expect(await screen.findByText(COMPLETE_COPY.settingsFailed)).toBeOnTheScreen();
  });
});
