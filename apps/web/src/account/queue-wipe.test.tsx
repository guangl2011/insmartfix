import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createServerClock, draftKey, queueKey, systemClock } from '@insmartfix/core';
import { createPhotoStore, type KeyValue } from '../adapters/photos';
import {
  getDraftStore,
  getLiveQueue,
  resetDraftStoreForTests,
  resetLiveQueueForTests,
} from '../completion';
import { IdentityProvider, ShellProvider, type ShellPorts } from '../shell';
import { ACCOUNT_COPY, AccountView } from './AccountView';
import { wipeUserData } from './wipe';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/account',
}));

const ME = { user_id: 'u1', name: 'Marco', role: 'contractor', tenant_id: 't' } as never;
const WO1 = '00000000-0000-4000-8000-000000000501';
const WO2 = '00000000-0000-4000-8000-000000000502';
const report = {
  failure_code: 'A',
  actual_fault_matched: true,
  parts_used: [],
  labor_hours: 1,
  technician_id: 'Marco',
};

function memoryKv(): KeyValue & { size: () => number } {
  const m = new Map<string, Blob>();
  return {
    get: async (k) => m.get(k),
    set: async (k, v) => void m.set(k, v),
    del: async (k) => void m.delete(k),
    keys: async () => [...m.keys()],
    size: () => m.size,
  };
}

const offline = {
  connectivity: { isOnline: () => false, subscribe: () => () => {} },
  visibility: { isVisible: () => true, subscribe: () => () => {} },
};

function liveQueue(kv = memoryKv()) {
  const requests: Request[] = [];
  const photos = createPhotoStore(kv);
  const live = getLiveQueue('u1', offline, {
    photos,
    api: {
      origin: 'http://app.test',
      fetchImpl: async (r) => (requests.push(r), Response.json({})),
    },
  });
  return { live, requests, kv, photos };
}

beforeEach(() => {
  window.localStorage.clear();
  resetDraftStoreForTests(null);
  resetLiveQueueForTests();
});

describe('T-AUTH-13: sign-out wipes the live queue and its photos (FR-8.1)', () => {
  it('clears the queue instance, its storage and the stored photos, and a later queue starts empty', async () => {
    const { live, kv, photos } = liveQueue();
    const id = await photos.put('u1', WO1, new Blob(['x'], { type: 'image/jpeg' }));
    await live.queue.enqueueCompletion(WO1, report, [{ local_id: id }]);
    expect(await live.queue.list()).toHaveLength(2);
    expect(window.localStorage.getItem(queueKey('u1'))).not.toBeNull();

    await wipeUserData('u1');

    expect(window.localStorage.getItem(queueKey('u1'))).toBeNull();
    expect(kv.size()).toBe(0);
    expect(await live.queue.list()).toEqual([]);
    // Disposed: a fresh queue is created for the next session, not the wiped one.
    expect(getLiveQueue('u1', offline, {}).queue).not.toBe(live.queue);
  });

  it('is safe when this tab never created a queue', async () => {
    await expect(wipeUserData('u1')).resolves.toBeUndefined();
  });
});

describe('T-ACCT-1: the unsent warning counts queued completions (FR-8.1)', () => {
  function open() {
    const ports: ShellPorts = {
      connectivity: { isOnline: () => true, subscribe: () => () => {} },
      visibility: offline.visibility,
      clock: createServerClock(systemClock()),
    };
    render(
      <ShellProvider ports={ports}>
        <IdentityProvider me={ME}>
          <AccountView supportUrl="https://help.test/support" />
        </IdentityProvider>
      </ShellProvider>,
    );
    return userEvent.setup();
  }

  it('a queued completion with no draft is one unsent report; with its draft still one', async () => {
    const { live } = liveQueue();
    await live.queue.enqueueCompletion(WO1, report, []);
    await live.queue.enqueueCompletion(WO2, report, []);
    window.localStorage.setItem(
      draftKey('u1', WO2),
      JSON.stringify({ v: 1, userId: 'u1', woId: WO2, updatedAt: 1, data: { notes: 'x' } }),
    );
    const user = open();
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByTestId('signout-unsent')).toHaveTextContent(ACCOUNT_COPY.unsent(2));
    await getDraftStore().dispose();
  });

  it('counts a stored queue when no queue instance exists, and says unknown when it is unreadable', async () => {
    window.localStorage.setItem(
      queueKey('u1'),
      JSON.stringify({ v: 1, items: [{ kind: 'complete', woId: WO1 }], uploaded: {} }),
    );
    let user = open();
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByTestId('signout-unsent')).toHaveTextContent(ACCOUNT_COPY.unsent(1));
    await getDraftStore().dispose();
    document.body.innerHTML = '';

    window.localStorage.setItem(queueKey('u1'), '{not json');
    user = open();
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByTestId('signout-unsent-unknown')).toBeInTheDocument();
  });
});
