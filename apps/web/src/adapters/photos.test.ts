import { describe, expect, it, vi } from 'vitest';
import {
  browserImageDeps,
  createPhotoStore,
  fitWithin,
  MAX_PHOTO_EDGE,
  PhotoError,
  preparePhoto,
  type KeyValue,
} from './photos';

function memoryKv(): KeyValue & { map: Map<string, Blob> } {
  const map = new Map<string, Blob>();
  return {
    map,
    get: async (k) => map.get(k),
    set: async (k, v) => void map.set(k, v),
    del: async (k) => void map.delete(k),
    keys: async () => [...map.keys()],
  };
}

describe('T-PHOTO-1 (W): resize to at most 2048 px on the long edge (FR-7.7)', () => {
  it('scales the long edge down to 2048 and keeps the aspect ratio', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1536, height: 2048 });
    expect(MAX_PHOTO_EDGE).toBe(2048);
  });

  it('never upscales a small photo', () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(2048, 2048)).toEqual({ width: 2048, height: 2048 });
  });

  it('preparePhoto draws at the fitted size and returns a JPEG', async () => {
    const encode = vi.fn(async (_s: unknown, w: number, h: number) => {
      void w;
      void h;
      return new Blob(['x'], { type: 'image/jpeg' });
    });
    const close = vi.fn();
    const out = await preparePhoto(new File(['a'], 'a.png', { type: 'image/png' }), {
      decode: async () => ({ width: 4000, height: 3000, source: {}, close }),
      encode,
    });
    expect(out.type).toBe('image/jpeg');
    expect(encode).toHaveBeenCalledWith({}, 2048, 1536);
    expect(close).toHaveBeenCalled();
  });

  it('refuses a file that is not an image, an empty file and an undecodable one', async () => {
    const deps = {
      decode: async () => ({ width: 1, height: 1, source: {}, close() {} }),
      encode: async () => new Blob(['x'], { type: 'image/jpeg' }),
    };
    await expect(
      preparePhoto(new File(['a'], 'a.pdf', { type: 'application/pdf' }), deps),
    ).rejects.toMatchObject({ reason: 'type' });
    await expect(
      preparePhoto(new File([], 'a.jpg', { type: 'image/jpeg' }), deps),
    ).rejects.toBeInstanceOf(PhotoError);
    await expect(
      preparePhoto(new File(['a'], 'a.heic', { type: 'image/heic' }), {
        ...deps,
        decode: async () => {
          throw new Error('cannot decode');
        },
      }),
    ).rejects.toMatchObject({ reason: 'decode' });
  });

  it('refuses a result over the 10 MB server limit', async () => {
    const big = { size: 10 * 1024 * 1024 + 1, type: 'image/jpeg' } as Blob;
    await expect(
      preparePhoto(new File(['a'], 'a.jpg', { type: 'image/jpeg' }), {
        decode: async () => ({ width: 10, height: 10, source: {}, close() {} }),
        encode: async () => big,
      }),
    ).rejects.toMatchObject({ reason: 'too_large' });
  });
});

describe('preparePhoto when no decoder can open the file (T-PHOTO-2, WebKit offline)', () => {
  const failing = {
    decode: async () => {
      throw new Error('no decoder');
    },
    encode: async () => new Blob(['x'], { type: 'image/jpeg' }),
  };
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

  it('sends a PNG or JPEG within the server limit as picked', async () => {
    const file = new File([png], 'a.png', { type: 'image/png' });
    expect(await preparePhoto(file, failing)).toBe(file);
    const jpg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'a.jpg', {
      type: 'image/jpeg',
    });
    expect(await preparePhoto(jpg, failing)).toBe(jpg);
  });

  it('sends the file as picked when it decodes but cannot be re-encoded', async () => {
    const file = new File([png], 'a.png', { type: 'image/png' });
    const encodeFails = {
      decode: async () => ({ width: 1, height: 1, source: {}, close() {} }),
      encode: async () => {
        throw new Error('canvas cannot encode');
      },
    };
    expect(await preparePhoto(file, encodeFails)).toBe(file);
  });

  it('keeps a declared PNG or JPEG whose bytes cannot be read yet (WebKit offline)', async () => {
    const unreadable = (type: string) => {
      const f = new File([png], 'a', { type });
      f.slice = () => {
        throw new DOMException('The I/O read operation failed.', 'NotReadableError');
      };
      return f;
    };
    const f = unreadable('image/png');
    expect(await preparePhoto(f, failing)).toBe(f);
    await expect(preparePhoto(unreadable('image/heic'), failing)).rejects.toMatchObject({
      reason: 'decode',
    });
  });

  it('still refuses a file whose bytes are not a JPEG or PNG', async () => {
    const bad = new File([new Uint8Array([1, 2, 3, 4])], 'a.png', { type: 'image/png' });
    await expect(preparePhoto(bad, failing)).rejects.toMatchObject({ reason: 'decode' });
  });
});

describe('photo store (queued blobs live on the device)', () => {
  it('serves a photo IndexedDB refused from memory, and persists it when online (WebKit offline)', async () => {
    const kv = memoryKv();
    const realSet = kv.set;
    kv.set = async () => {
      throw new DOMException('The I/O read operation failed.', 'NotReadableError');
    };
    const store = createPhotoStore(kv);
    const blob = new Blob(['png'], { type: 'image/png' });
    const id = await store.put('u1', 'wo-1', blob);
    expect(await store.read('u1', id)).toBe(blob);
    kv.set = realSet;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(kv.map.get(id)).toBe(blob));
    await store.remove('u1', id);
    await expect(store.read('u1', id)).rejects.toThrow('missing');
  });

  it('keeps a photo per user and work order, and reads it back', async () => {
    const kv = memoryKv();
    const store = createPhotoStore(kv);
    const blob = new Blob(['jpg'], { type: 'image/jpeg' });
    const id = await store.put('u1', 'wo-1', blob);
    expect(await store.read('u1', id)).toBe(blob);
    await expect(store.read('u1', 'photo:u1:nope')).rejects.toThrow('missing');
    // L1: an id that is not this user's is refused, never read or deleted.
    await expect(store.read('u2', id)).rejects.toThrow('does not belong');
    await expect(store.remove('u2', id)).rejects.toThrow('does not belong');
    expect(await store.read('u1', id)).toBe(blob);
  });

  it('removes one photo, a work order and a whole user without touching others', async () => {
    const kv = memoryKv();
    const store = createPhotoStore(kv);
    const b = () => new Blob(['x'], { type: 'image/jpeg' });
    const a1 = await store.put('u1', 'wo-1', b());
    await store.put('u1', 'wo-1', b());
    const a2 = await store.put('u1', 'wo-2', b());
    const other = await store.put('u2', 'wo-1', b());
    await store.remove('u1', a1);
    expect(kv.map.size).toBe(3);
    await store.removeForWorkOrder('u1', 'wo-1');
    expect([...kv.map.keys()].sort()).toEqual([a2, other].sort());
    await store.removeAll('u1');
    expect([...kv.map.keys()]).toEqual([other]);
  });

  it("a user id with separators cannot reach another user's photos", async () => {
    const kv = memoryKv();
    const store = createPhotoStore(kv);
    const b = new Blob(['x'], { type: 'image/jpeg' });
    const other = await store.put('u1:x', 'wo', b);
    await store.put('u1', 'wo', b);
    await store.removeAll('u1');
    expect([...kv.map.keys()]).toEqual([other]);
  });
});

describe('browserImageDeps.decode falls back across engines (T-PHOTO-2, WebKit)', () => {
  const bmp = { width: 1, height: 1, close: vi.fn() };
  const file = new Blob([new Uint8Array([1])], { type: 'image/png' });

  it('retries createImageBitmap without the options bag when the engine rejects it', async () => {
    const spy = vi.fn(async (_f: Blob, opts?: unknown) => {
      if (opts) throw new TypeError('options not supported');
      return bmp;
    });
    vi.stubGlobal('createImageBitmap', spy);
    const d = await browserImageDeps.decode(file);
    expect([d.width, d.height]).toEqual([1, 1]);
    expect(spy).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });

  it('decodes through a data URL when blob loads fail (WebKit offline)', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('Loading error')));
    vi.stubGlobal(
      'FileReader',
      class {
        result = 'data:image/png;base64,AA==';
        onload: null | (() => void) = null;
        onerror: null | (() => void) = null;
        error = null;
        readAsDataURL() {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 3;
        naturalHeight = 2;
        src = '';
        decode = () => Promise.resolve();
      },
    );
    const d = await browserImageDeps.decode(file);
    expect([d.width, d.height]).toEqual([3, 2]);
    vi.unstubAllGlobals();
  });

  it('rejects when every strategy fails', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('no')));
    vi.stubGlobal(
      'FileReader',
      class {
        result = 'data:image/png;base64,AA==';
        onload: null | (() => void) = null;
        onerror: null | (() => void) = null;
        error = null;
        readAsDataURL() {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        decode = () => Promise.reject(new Error('bad'));
      },
    );
    await expect(browserImageDeps.decode(file)).rejects.toThrow();
    vi.unstubAllGlobals();
  });
});
