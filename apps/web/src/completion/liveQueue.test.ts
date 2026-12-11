import type { ConnectivityPort } from '@insmartfix/core';
import { createPhotoStore, type KeyValue } from '../adapters/photos';
import {
  disposeLiveQueue,
  getLiveQueue,
  resetLiveQueueForTests,
  wipeQueueForUser,
} from './liveQueue';

const WO = '00000000-0000-4000-8000-000000000504';

function memoryKv(): KeyValue {
  const m = new Map<string, Blob>();
  return {
    get: async (k) => m.get(k),
    set: async (k, v) => void m.set(k, v),
    del: async (k) => void m.delete(k),
    keys: async () => [...m.keys()],
  };
}

function env() {
  let online = false;
  const listeners = new Set<(o: boolean) => void>();
  const connectivity: ConnectivityPort = {
    isOnline: () => online,
    subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
  };
  const ports = { connectivity, visibility: { isVisible: () => true, subscribe: () => () => {} } };
  const requests: Request[] = [];
  const deps = {
    api: {
      origin: 'http://app.test',
      fetchImpl: async (r: Request) => {
        requests.push(r);
        return Response.json({ calibration_label: 'ok', record_updated: true });
      },
    },
    photos: createPhotoStore(memoryKv()),
  };
  return {
    ports,
    deps,
    requests,
    setOnline: (o: boolean) => {
      online = o;
      listeners.forEach((l) => l(o));
    },
  };
}

const report = {
  failure_code: 'A',
  actual_fault_matched: true,
  parts_used: [],
  labor_hours: 1,
  technician_id: 'Marco',
};

beforeEach(() => {
  window.localStorage.clear();
  resetLiveQueueForTests();
});

describe('the live queue is per user', () => {
  it('returns the same queue for the same user', () => {
    const e = env();
    expect(getLiveQueue('u1', e.ports, e.deps).queue).toBe(
      getLiveQueue('u1', e.ports, e.deps).queue,
    );
  });

  it("a different user disposes the old queue: the old user's report is never sent under the new session", async () => {
    const e = env();
    const a = getLiveQueue('u1', e.ports, e.deps);
    await a.queue.enqueueCompletion(WO, report, []);
    const b = getLiveQueue('u2', e.ports, e.deps);
    expect(b.queue).not.toBe(a.queue);
    const stop = b.queue.start();
    e.setOnline(true);
    await a.queue.flush();
    await b.queue.flush();
    expect(e.requests).toHaveLength(0);
    // It is still saved for u1, who will send it after signing in again.
    expect(window.localStorage.getItem('queue:u1')).toContain(WO);
    stop();
    await disposeLiveQueue();
  });
});

describe('wipeQueueForUser (sign-out, FR-8.1)', () => {
  it('forgets the queued report and the stored photos, with or without a live queue', async () => {
    const e = env();
    const id = await e.deps.photos.put(
      'u1',
      WO,
      new Blob([new Uint8Array(2)], { type: 'image/jpeg' }),
    );
    const live = getLiveQueue('u1', e.ports, e.deps);
    await live.queue.enqueueCompletion(WO, report, [{ local_id: id }]);
    await wipeQueueForUser('u1', e.ports, e.deps);
    expect(JSON.parse(window.localStorage.getItem('queue:u1') ?? '{"items":[]}').items).toEqual([]);
    await expect(e.deps.photos.read('u1', id)).rejects.toThrow();

    // No queue was created in this tab: the persisted copy is still cleared.
    resetLiveQueueForTests();
    const other = env();
    const p2 = await other.deps.photos.put('u3', WO, new Blob([new Uint8Array(2)]));
    window.localStorage.setItem(
      'queue:u3',
      JSON.stringify({ v: 1, items: [{ id: 'x', kind: 'complete', woId: WO }], uploaded: {} }),
    );
    await wipeQueueForUser('u3', other.ports, other.deps);
    expect(JSON.parse(window.localStorage.getItem('queue:u3') ?? '{"items":[]}').items).toEqual([]);
    await expect(other.deps.photos.read('u3', p2)).rejects.toThrow();
  });

  it("does not touch another user's queue", async () => {
    const e = env();
    await getLiveQueue('u1', e.ports, e.deps).queue.enqueueCompletion(WO, report, []);
    resetLiveQueueForTests();
    await wipeQueueForUser('u2', e.ports, e.deps);
    expect(window.localStorage.getItem('queue:u1')).toContain(WO);
  });
});
