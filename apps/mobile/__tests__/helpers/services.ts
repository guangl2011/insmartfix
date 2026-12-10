/** Test services: in-process contract mock, in-memory storage and controllable ports. */
import { createServerClock } from '@insmartfix/core';
import { createMockApi, type MockApi } from '@insmartfix/contracts/mocks';
import {
  createMemoryStorage,
  createFakeConnectivity,
  createFakeVisibility,
  type FakeClock,
} from '@insmartfix/core/testing';
import type { PhotoPort } from '../../src/completion/photos';
import {
  createAppServices,
  createMockFetch,
  type AppFetch,
  type AppServices,
} from '../../src/data';
import { getMobileConfig } from '../../src/config';

export const TEST_BASE_URL = 'http://api.test';

/** An in-memory camera/library/file store: `pick` hands out queued fake pictures. */
export interface FakePhotos extends PhotoPort {
  files: Map<string, Blob>;
  next: { width: number; height: number }[];
  stored: { uri: string; width: number; height: number }[];
}

export function createFakePhotos(): FakePhotos {
  const files = new Map<string, Blob>();
  let seq = 1;
  const fake: FakePhotos = {
    files,
    next: [],
    stored: [],
    async pick() {
      const n = fake.next.shift();
      return n ? { uri: `file:///picked/${files.size}.jpg`, ...n } : null;
    },
    async store(uri, target, userId) {
      fake.stored.push({ uri, ...target });
      const id = `file:///docs/${encodeURIComponent(userId)}/photo-${seq++}.jpg`;
      files.set(id, new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
      return id;
    },
    async read(id) {
      const b = files.get(id);
      if (!b) throw new Error('missing photo');
      return b;
    },
    async remove(id) {
      files.delete(id);
    },
    async removeAll(userId) {
      for (const k of [...files.keys()])
        if (k.startsWith(`file:///docs/${encodeURIComponent(userId)}/`)) files.delete(k);
    },
  };
  return fake;
}

export interface TestServices {
  photos: FakePhotos;
  services: AppServices;
  mock: MockApi;
  connectivity: ReturnType<typeof createFakeConnectivity>;
  visibility: ReturnType<typeof createFakeVisibility>;
  storage: ReturnType<typeof createMemoryStorage>;
}

export interface TestServiceOptions {
  mock?: MockApi;
  storage?: ReturnType<typeof createMemoryStorage>;
  /** A fake device clock (drives the 20 s inbox refresh deterministically). */
  deviceClock?: FakeClock;
  /** Wraps the transport (e.g. to hold a request open and observe an in-flight state). */
  wrapFetch?: (inner: AppFetch) => AppFetch;
}

/** A transport wrapper that holds matching requests until `release()` (in-flight UI states). */
export function gate(match: string) {
  let open!: () => void;
  const opened = new Promise<void>((r) => {
    open = r;
  });
  return {
    wrap:
      (inner: AppFetch): AppFetch =>
      async (req) => {
        if (new URL(req.url).pathname.includes(match)) await opened;
        return inner(req);
      },
    release: () => open(),
  };
}

export function createTestServices(opts: TestServiceOptions = {}): TestServices {
  const mock = opts.mock ?? createMockApi({ baseUrl: TEST_BASE_URL });
  const connectivity = createFakeConnectivity(true);
  const visibility = createFakeVisibility(true);
  const storage = opts.storage ?? createMemoryStorage();
  const photos = createFakePhotos();
  const services = createAppServices(
    getMobileConfig({ EXPO_PUBLIC_DATA_SOURCE: 'mock', EXPO_PUBLIC_API_BASE_URL: TEST_BASE_URL }),
    {
      mock,
      fetch: (opts.wrapFetch ?? ((f) => f))(createMockFetch(mock)),
      connectivity: connectivity.port,
      visibility: visibility.port,
      storage,
      photos,
      ...(opts.deviceClock ? { clock: createServerClock(opts.deviceClock) } : {}),
    },
  );
  return { services, mock, connectivity, visibility, storage, photos };
}
