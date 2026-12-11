import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createServerClock, queueKey, systemClock, type ConnectivityPort } from '@insmartfix/core';
import { createPhotoStore, resetPhotoStoreForTests, type KeyValue } from '../adapters/photos';
import { resetDraftStoreForTests } from '../completion';
import { getLiveQueue, resetLiveQueueForTests } from '../completion/liveQueue';
import { IdentityProvider, ShellProvider, type ShellPorts } from '../shell';
import { AccountView } from './AccountView';
import { signOut } from './signOut';
import { markPendingWipe, readPendingWipes, WIPE_PENDING_KEY, wipeUserData } from './wipe';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/account',
}));

const WO = '00000000-0000-4000-8000-000000000504';
const ORIGIN = 'http://app.test';
const ls = window.localStorage;
const report = {
  failure_code: 'A',
  actual_fault_matched: true,
  parts_used: [],
  labor_hours: 1,
  technician_id: 'Marco',
};

function memoryKv(): KeyValue {
  const m = new Map<string, Blob>();
  return {
    get: async (k) => m.get(k),
    set: async (k, v) => void m.set(k, v),
    del: async (k) => void m.delete(k),
    keys: async () => [...m.keys()],
  };
}

function ports(online: boolean) {
  const listeners = new Set<(o: boolean) => void>();
  const connectivity: ConnectivityPort = {
    isOnline: () => online,
    subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
  };
  return {
    connectivity,
    visibility: { isVisible: () => true, subscribe: () => () => {} },
    go: (o: boolean) => {
      online = o;
      listeners.forEach((l) => l(o));
    },
  };
}

beforeEach(() => {
  ls.clear();
  resetDraftStoreForTests(null);
  resetLiveQueueForTests();
  replace.mockClear();
});
afterEach(() => {
  resetPhotoStoreForTests(null);
  resetLiveQueueForTests();
});

/** A queue for `uid` whose requests wait until `release()`; `sent` counts requests that started. */
function heldQueue(uid: string, photos = createPhotoStore(memoryKv())) {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const sent: Request[] = [];
  const p = ports(false);
  const { queue } = getLiveQueue(uid, p, {
    photos,
    api: {
      origin: ORIGIN,
      fetchImpl: async (r: Request) => {
        sent.push(r);
        await gate;
        return Response.json({ photo_id: 'srv', calibration_label: 'ok', record_updated: true });
      },
    },
  });
  return { queue, p, release, sent, photos };
}

describe('MEDIUM-1: a user switch cannot let the old queue write itself back after the wipe', () => {
  it('a completion in flight for u1 when u2 signs in: u1 is wiped and stays wiped after the response', async () => {
    const { queue, p, release, sent } = heldQueue('u1');
    await queue.enqueueCompletion(WO, report, []);
    expect(ls.getItem(queueKey('u1'))).toContain(WO);
    p.go(true);
    void queue.flush();
    await waitFor(() => expect(sent).toHaveLength(1)); // the request is in flight

    // u2 signs in: u1's queue is retired without being waited for, then u1 is wiped.
    getLiveQueue('u2', ports(true), {
      api: { origin: ORIGIN, fetchImpl: async () => new Response() },
    });
    const wiping = wipeUserData('u1');
    release(); // the old response arrives only now
    await wiping;
    await new Promise((r) => setTimeout(r, 50));

    expect(ls.getItem(queueKey('u1'))).toBeNull();
    expect(Object.keys(ls).filter((k) => k.startsWith('queue:u1'))).toEqual([]);
    expect(await queue.list()).toEqual([]);
  });

  it('a photo upload in flight for u1 behaves the same, and no further request starts', async () => {
    const photos = createPhotoStore(memoryKv());
    const id = await photos.put('u1', WO, new Blob([new Uint8Array(2)], { type: 'image/jpeg' }));
    const { queue, p, release, sent } = heldQueue('u1', photos);
    await queue.enqueuePhoto(WO, id);
    p.go(true);
    await waitFor(() => expect(sent).toHaveLength(1));
    getLiveQueue('u2', ports(true), {
      api: { origin: ORIGIN, fetchImpl: async () => new Response() },
    });
    const wiping = wipeUserData('u1');
    release();
    await wiping;
    await new Promise((r) => setTimeout(r, 50));
    expect(ls.getItem(queueKey('u1'))).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it('LOW-3: a photo whose read finishes after the queue was retired is never uploaded', async () => {
    let finishRead: () => void = () => {};
    const base = createPhotoStore(memoryKv());
    const id = await base.put('u1', WO, new Blob([new Uint8Array(2)], { type: 'image/jpeg' }));
    const slow = {
      ...base,
      read: async (u: string, l: string) => {
        await new Promise<void>((r) => (finishRead = r));
        return base.read(u, l);
      },
    };
    const { queue, p, sent } = heldQueue('u1', slow as never);
    await queue.enqueuePhoto(WO, id);
    p.go(true);
    await waitFor(() => expect(typeof finishRead).toBe('function'));
    await new Promise((r) => setTimeout(r, 10));
    getLiveQueue('u2', ports(true), {
      api: { origin: ORIGIN, fetchImpl: async () => new Response() },
    });
    finishRead();
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(0);
  });
});

describe('MEDIUM-2: sign-out stops the queue BEFORE the logout request and restores it if logout fails', () => {
  const ME = { user_id: 'u1', name: 'Marco', role: 'contractor', tenant_id: 't' } as never;
  function view(fetchImpl: (r: Request) => Promise<Response>) {
    const shell: ShellPorts = { ...ports(true), clock: createServerClock(systemClock()) };
    render(
      <ShellProvider ports={shell}>
        <IdentityProvider me={ME}>
          <AccountView api={{ origin: ORIGIN, fetchImpl }} supportUrl="https://help.test/s" />
        </IdentityProvider>
      </ShellProvider>,
    );
    return userEvent.setup();
  }

  it('nothing is sent while the logout request is out; a failed logout resumes sending', async () => {
    const sentByQueue: Request[] = [];
    const p = ports(false);
    const { queue } = getLiveQueue('u1', p, {
      photos: createPhotoStore(memoryKv()),
      api: {
        origin: ORIGIN,
        fetchImpl: async (r: Request) => {
          sentByQueue.push(r);
          return Response.json({ calibration_label: 'ok', record_updated: true });
        },
      },
    });
    await queue.enqueueCompletion(WO, report, []);
    let logoutCalls = 0;
    queue.start(); // flushes on connectivity, as the app's runner does
    let queueRequestsAtLogout = -1;
    let queueRequestsDuringLogout = -1;
    const user = view(async () => {
      logoutCalls++;
      queueRequestsAtLogout = sentByQueue.length;
      p.go(true); // connectivity returns mid sign-out: a paused queue must not send
      await new Promise((r) => setTimeout(r, 30));
      queueRequestsDuringLogout = sentByQueue.length;
      return new Response(null, { status: 500 }); // logout fails
    });
    await user.click(screen.getByTestId('action-primary'));
    await user.click(await screen.findByTestId('signout-confirm'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(logoutCalls).toBe(1);
    expect(queueRequestsAtLogout).toBe(0);
    expect(queueRequestsDuringLogout).toBe(0); // paused: the reconnect did not send
    // The user is still signed in: the queue resumed and sends the saved report, exactly once.
    await waitFor(() => expect(sentByQueue).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(sentByQueue).toHaveLength(1);
  });
});

describe('MEDIUM (gate): sign-out is never stalled by a request that does not answer', () => {
  const ME = { user_id: 'u1', name: 'Marco', role: 'contractor', tenant_id: 't' } as never;

  it('a hung in-flight upload does not block sign-out, and the late answer writes nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let answerLate: () => void = () => {};
      const p = ports(false);
      const { queue } = getLiveQueue('u1', p, {
        photos: createPhotoStore(memoryKv()),
        api: {
          origin: ORIGIN,
          fetchImpl: async () => {
            await new Promise<void>((r) => (answerLate = r)); // never answers during the test
            return Response.json({ calibration_label: 'ok', record_updated: true });
          },
        },
      });
      await queue.enqueueCompletion(WO, report, []);
      queue.start();
      p.go(true);
      await vi.waitFor(() => expect(typeof answerLate).toBe('function'));
      const shell: ShellPorts = { ...ports(true), clock: createServerClock(systemClock()) };
      render(
        <ShellProvider ports={shell}>
          <IdentityProvider me={ME}>
            <AccountView
              api={{ origin: ORIGIN, fetchImpl: async () => new Response(null, { status: 204 }) }}
              supportUrl="https://help.test/s"
            />
          </IdentityProvider>
        </ShellProvider>,
      );
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(screen.getByTestId('action-primary'));
      await user.click(await screen.findByTestId('signout-confirm'));
      await vi.advanceTimersByTimeAsync(10_000);
      await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
      expect(ls.getItem(queueKey('u1'))).toBeNull();
      answerLate();
      await vi.advanceTimersByTimeAsync(100);
      expect(ls.getItem(queueKey('u1'))).toBeNull(); // the disposed queue wrote nothing back
    } finally {
      vi.useRealTimers();
    }
  });

  it('a second sign-out while one is running joins it: one logout request, one wipe', async () => {
    let logouts = 0;
    const fetchImpl = async () => {
      logouts++;
      await new Promise((r) => setTimeout(r, 20));
      return new Response(null, { status: 204 });
    };
    const [a, b] = await Promise.all([
      signOut('u1', { origin: ORIGIN, fetchImpl }),
      signOut('u1', { origin: ORIGIN, fetchImpl }),
    ]);
    expect(logouts).toBe(1);
    expect(a).toEqual(b);
    // A later sign-out runs normally.
    await signOut('u1', { origin: ORIGIN, fetchImpl });
    expect(logouts).toBe(2);
  });
});

describe('LOW-1: ifx:wipe-pending is a list, so a second failure never overwrites the first', () => {
  it('keeps every user whose wipe failed, once each, and reads an older bare id', async () => {
    await markPendingWipe('u1');
    await markPendingWipe('u2');
    await markPendingWipe('u1');
    expect(await readPendingWipes()).toEqual(['u1', 'u2']);
    ls.setItem(WIPE_PENDING_KEY, 'u9');
    expect(await readPendingWipes()).toEqual(['u9']);
    // A bare id that happens to parse as JSON is still a user id, never dropped.
    for (const bare of ['123', 'true', 'null']) {
      ls.setItem(WIPE_PENDING_KEY, bare);
      expect(await readPendingWipes()).toEqual([bare]);
    }
  });
});

void act;
