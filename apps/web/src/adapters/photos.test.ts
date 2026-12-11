import { createIdbPhotoStore } from './photoStore';
import {
  fitWithin,
  MAX_SOURCE_BYTES,
  MAX_UPLOAD_BYTES,
  preparePhoto,
  type ImageCodec,
} from './image';

/** A just-enough IndexedDB: one object store of key to value, with asynchronous requests. */
function fakeIdb(): IDBFactory {
  const data = new Map<string, unknown>();
  const req = <T>(compute: () => T) => {
    const r: Record<string, unknown> = {};
    queueMicrotask(() => {
      try {
        r.result = compute();
        (r.onsuccess as (() => void) | undefined)?.();
      } catch (e) {
        r.error = e;
        (r.onerror as (() => void) | undefined)?.();
      }
    });
    return r as unknown as IDBRequest<T>;
  };
  const objectStore = {
    put: (v: unknown, k: string) => req(() => (data.set(k, v), k)),
    get: (k: string) => req(() => data.get(k)),
    delete: (k: string) => req(() => data.delete(k)),
    getAllKeys: () => req(() => [...data.keys()]),
  };
  const db = {
    createObjectStore: () => objectStore,
    transaction: () => ({ objectStore: () => objectStore }),
  };
  return {
    open: () => {
      const r: Record<string, unknown> = { result: db };
      queueMicrotask(() => {
        (r.onupgradeneeded as (() => void) | undefined)?.();
        (r.onsuccess as (() => void) | undefined)?.();
      });
      return r;
    },
  } as unknown as IDBFactory;
}

const blob = (n = 1) => new Blob([new Uint8Array(n)], { type: 'image/jpeg' });

describe('the IndexedDB photo store (FR-7.7)', () => {
  it('stores, reads and removes a photo per user and job', async () => {
    const s = createIdbPhotoStore(() => fakeIdb());
    await s.put('u1', 'wo1', 'p1', blob());
    expect(await s.get('u1', 'wo1', 'p1')).toBeInstanceOf(Blob);
    expect(await s.get('u2', 'wo1', 'p1')).toBeNull();
    await s.remove('u1', 'wo1', 'p1');
    expect(await s.get('u1', 'wo1', 'p1')).toBeNull();
  });

  it('removeJob drops one job and removeAll drops one user, never another', async () => {
    const s = createIdbPhotoStore(() => fakeIdb());
    await s.put('u1', 'wo1', 'a', blob());
    await s.put('u1', 'wo2', 'b', blob());
    await s.put('u2', 'wo1', 'c', blob());
    await s.removeJob('u1', 'wo1');
    expect(await s.get('u1', 'wo1', 'a')).toBeNull();
    expect(await s.get('u1', 'wo2', 'b')).not.toBeNull();
    await s.removeAll('u1');
    expect(await s.get('u1', 'wo2', 'b')).toBeNull();
    expect(await s.get('u2', 'wo1', 'c')).not.toBeNull();
  });

  it('rejects when IndexedDB is not available, and tries again next time', async () => {
    const holder: { f?: IDBFactory } = {};
    const s = createIdbPhotoStore(() => holder.f);
    await expect(s.get('u', 'w', 'l')).rejects.toThrow(/not available/);
    holder.f = fakeIdb();
    await expect(s.get('u', 'w', 'l')).resolves.toBeNull();
  });
});

describe('preparePhoto (T-PHOTO-1)', () => {
  const file = (type = 'image/png', size = 100) =>
    new File([new Uint8Array(size)], 'x', { type }) as File;
  const codec = (over: Partial<ImageCodec> = {}): ImageCodec => ({
    size: async () => ({ width: 4000, height: 3000 }),
    toJpeg: async () => blob(5),
    ...over,
  });

  it('fits within 2048 on the long edge and never upscales', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1536, height: 2048 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('re-encodes an image as JPEG at the fitted size', async () => {
    const toJpeg = vi.fn(async () => blob(5));
    const r = await preparePhoto(file(), codec({ toJpeg }));
    expect(r.ok).toBe(true);
    expect(toJpeg).toHaveBeenCalledWith(expect.anything(), { width: 2048, height: 1536 }, 0.8);
  });

  it.each([
    ['a non-image', file('application/pdf'), codec(), 'not_image'],
    ['an enormous source', file('image/png', MAX_SOURCE_BYTES + 1), codec(), 'too_big'],
    [
      'an output over the server limit',
      file(),
      codec({
        toJpeg: async () =>
          new Blob([new Uint8Array(MAX_UPLOAD_BYTES + 1)], { type: 'image/jpeg' }),
      }),
      'too_big',
    ],
    [
      'a decode failure',
      file(),
      codec({
        size: async () => {
          throw new Error('bad');
        },
      }),
      'failed',
    ],
    [
      'an empty or non-jpeg result',
      file(),
      codec({ toJpeg: async () => new Blob([], { type: 'image/jpeg' }) }),
      'failed',
    ],
  ])('refuses %s', async (_n, f, c, error) => {
    expect(await preparePhoto(f, c)).toEqual({ ok: false, error });
  });
});
