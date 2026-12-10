/** QueueProvider: a session change disposes the old queue; photo files are removed after completion. */
import { WO } from '@insmartfix/contracts/mocks';
import { createOfflineQueue } from '@insmartfix/core';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Pressable, Text, View } from 'react-native';
import { useSession } from '../../src/auth';
import { useQueue } from '../../src/queue/QueueProvider';
import { appRoutes } from '../helpers/router';
import { createTestServices } from '../helpers/services';
import { seedSession } from '../helpers/session';

jest.setTimeout(30000);

const REPORT = {
  failure_code: 'COMP-CONTACTOR',
  actual_fault_matched: true,
  parts_used: [],
  labor_hours: 1,
  technician_id: 'x',
};

function Probe() {
  const s = useSession();
  const q = useQueue();
  return (
    <View testID="probe">
      <Text testID="status">{s.status}</Text>
      <Pressable testID="clear" onPress={() => void s.clearLocalSession()} />
      <Pressable testID="sign-in-ana" onPress={() => void s.signIn('ana@test.insmart.ai', 'pw')} />
      <Pressable
        testID="complete-with-file"
        onPress={() => {
          void (async () => {
            q?.trackPhoto(WO.arrived, 'file:///docs/leftover.jpg');
            await q?.queue.enqueueCompletion(WO.arrived, REPORT, []);
            await q?.queue.flush();
          })();
        }}
      />
    </View>
  );
}
const routes = (services: ReturnType<typeof createTestServices>['services']) => ({
  ...appRoutes(services),
  probe: Probe,
});

describe('QueueProvider (M5-T9 N1)', () => {
  it('N1: a session change mid-flush never sends the old queue under the new token', async () => {
    const sent: { path: string; auth: string | null }[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const t = createTestServices({
      wrapFetch: (inner) => async (req) => {
        const path = new URL(req.url).pathname;
        if (/\/(photos|complete)$/.test(path)) {
          sent.push({ path, auth: req.headers.get('Authorization') });
          await held;
        }
        return inner(req);
      },
    });
    const a = seedSession(t.mock);
    t.connectivity.set(false);
    for (const n of ['a', 'b']) {
      t.photos.files.set(
        `file:///docs/${a.user_id}/${n}.jpg`,
        new Blob(['x'], { type: 'image/jpeg' }),
      );
    }
    const q = createOfflineQueue({
      userId: a.user_id,
      storage: t.storage,
      transport: { uploadPhoto: jest.fn(), complete: jest.fn() } as never,
      connectivity: t.connectivity.port,
    });
    await q.enqueuePhoto(WO.arrived, `file:///docs/${a.user_id}/a.jpg`);
    await q.enqueuePhoto(WO.arrived, `file:///docs/${a.user_id}/b.jpg`);
    await q.enqueueCompletion(WO.arrived, REPORT, []);
    await renderRouter(routes(t.services), { initialUrl: '/probe' });
    await screen.findByTestId('probe');
    await act(async () => {
      t.connectivity.set(true); // user A's live queue starts: the first photo is in flight
    });
    await waitFor(() => expect(sent).toHaveLength(1));
    const tokenA = sent[0]!.auth;

    await fireEvent.press(screen.getByTestId('clear')); // e.g. a 401 from some other call
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signedOut'));
    await fireEvent.press(screen.getByTestId('sign-in-ana')); // a different user, a different token
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signedIn'));
    await act(async () => {
      release();
    });
    await act(async () => {}); // let any (wrongly) continuing pass run
    expect(sent).toHaveLength(1); // only the request already in flight, under A's token
    expect(sent.every((r) => r.auth === tokenA)).toBe(true);
  });

  it('the completed backstop deletes tracked files that were never reported as uploaded', async () => {
    const t = createTestServices();
    seedSession(t.mock);
    t.photos.files.set('file:///docs/leftover.jpg', new Blob(['x'], { type: 'image/jpeg' }));
    await renderRouter(routes(t.services), { initialUrl: '/probe' });
    await screen.findByTestId('probe');
    await fireEvent.press(screen.getByTestId('complete-with-file'));
    await waitFor(() =>
      expect(t.mock.db.workorders.find((w) => w.wo_id === WO.arrived)!.completion).not.toBeNull(),
    );
    await waitFor(() => expect(t.photos.files.has('file:///docs/leftover.jpg')).toBe(false));
  });
});
