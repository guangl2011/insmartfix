/**
 * Completion photos on the web (FR-7.7, T-PHOTO-1): resize on the device to at most 2048 px, keep
 * the JPEG in IndexedDB (`idb-keyval`) until the offline queue has uploaded it, and delete it on
 * confirmation, removal or sign-out. Canvas re-encoding also drops embedded metadata (the server
 * strips again).
 */
import { createStore, del, get, keys as idbKeys, set, type UseStore } from 'idb-keyval';

export const MAX_PHOTO_EDGE = 2048;
export const PHOTO_QUALITY = 0.8;
/** The server's per-photo limit. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
/** A phone original; anything bigger is not a photo from a camera. */
const MAX_INPUT_BYTES = 64 * 1024 * 1024;

export type PhotoErrorReason = 'type' | 'empty' | 'decode' | 'too_large';

export class PhotoError extends Error {
  override readonly name = 'PhotoError';
  constructor(
    readonly reason: PhotoErrorReason,
    readonly detail = '',
  ) {
    super(`Photo refused: ${reason}`);
  }
}

/** The size that fits `width` x `height` within `max` on the long edge, never upscaling. */
export function fitWithin(width: number, height: number, max = MAX_PHOTO_EDGE) {
  const long = Math.max(width, height);
  if (!(long > max)) return { width, height };
  const scale = max / long;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export interface Decoded {
  width: number;
  height: number;
  source: unknown;
  close(): void;
}

export interface ImageDeps {
  decode(file: Blob): Promise<Decoded>;
  encode(source: unknown, width: number, height: number): Promise<Blob>;
}

function bitmapDecoded(bmp: ImageBitmap): Decoded {
  if (!(bmp.width > 0 && bmp.height > 0)) throw new Error('Empty bitmap');
  return { width: bmp.width, height: bmp.height, source: bmp, close: () => bmp.close() };
}

function dataUrlToBlob(url: string): Blob {
  const [head = '', body = ''] = url.split(',');
  if (!head.startsWith('data:image/jpeg') || !body) throw new Error('Encode failed');
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: 'image/jpeg' });
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
    reader.readAsDataURL(file);
  });
}

/**
 * `<img>` fallback; the browser applies EXIF orientation to the element by default. A `data:` URL
 * goes first: WebKit routes `blob:` loads through the network layer, so they fail while the
 * device is offline (the photo is picked offline in the field), while `data:` never leaves the page.
 */
async function elementDecoded(file: Blob): Promise<Decoded> {
  const sources: Array<() => Promise<{ url: string; revoke(): void }>> = [
    async () => ({ url: await readAsDataUrl(file), revoke: () => undefined }),
    async () => {
      const url = URL.createObjectURL(file);
      return { url, revoke: () => URL.revokeObjectURL(url) };
    },
  ];
  let last: unknown;
  for (const open of sources) {
    try {
      const { url, revoke } = await open();
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        if (!(img.naturalWidth > 0 && img.naturalHeight > 0)) throw new Error('Empty image');
        return {
          width: img.naturalWidth,
          height: img.naturalHeight,
          source: img,
          close: () => undefined,
        };
      } finally {
        revoke();
      }
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** Real browser: `createImageBitmap` (honours EXIF orientation) + canvas JPEG. */
export const browserImageDeps: ImageDeps = {
  async decode(file) {
    // Engines differ: some (older WebKit) reject the options bag, and some cannot decode a Blob in
    // createImageBitmap at all. Try the orientation-aware path first, then plain, then <img>.
    const attempts: Array<() => Promise<Decoded>> = [
      async () => bitmapDecoded(await createImageBitmap(file, { imageOrientation: 'from-image' })),
      async () => bitmapDecoded(await createImageBitmap(file)),
      () => elementDecoded(file),
    ];
    let last: unknown;
    for (const attempt of attempts) {
      try {
        return await attempt();
      } catch (e) {
        last = e;
      }
    }
    throw last;
  },
  async encode(source, width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No 2D canvas');
    // JPEG has no alpha: a transparent PNG would turn black without a white ground.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source as CanvasImageSource, 0, 0, width, height);
    // `toBlob` can hand back null (or throw) in some engines for a canvas it cannot encode;
    // `toDataURL` is the older path and is tried before giving up.
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', PHOTO_QUALITY),
      );
      if (blob && blob.size > 0) return blob;
    } catch {
      // fall through to toDataURL
    }
    return dataUrlToBlob(canvas.toDataURL('image/jpeg', PHOTO_QUALITY));
  },
};

/** Validates, decodes and re-encodes one picked file as a JPEG of at most 2048 px. */
export async function preparePhoto(file: Blob, deps: ImageDeps = browserImageDeps): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new PhotoError('type');
  if (file.size === 0) throw new PhotoError('empty');
  if (file.size > MAX_INPUT_BYTES) throw new PhotoError('too_large');
  let decoded: Decoded;
  try {
    decoded = await deps.decode(file);
  } catch (e) {
    throw new PhotoError('decode', `decode:${String(e)}`);
  }
  try {
    const { width, height } = fitWithin(decoded.width, decoded.height);
    const out = await deps.encode(decoded.source, width, height);
    if (out.size === 0) throw new PhotoError('decode');
    if (out.size > MAX_PHOTO_BYTES) throw new PhotoError('too_large');
    return out;
  } catch (e) {
    throw e instanceof PhotoError ? e : new PhotoError('decode', `encode:${String(e)}`);
  } finally {
    decoded.close();
  }
}

/** The slice of idb-keyval the store uses, so tests run on a map. */
export interface KeyValue {
  get(key: string): Promise<Blob | undefined>;
  set(key: string, value: Blob): Promise<void>;
  del(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export function idbKeyValue(): KeyValue {
  let store: UseStore | undefined;
  const s = () => (store ??= createStore('insmartfix-photos', 'blobs'));
  return {
    get: (k) => get<Blob>(k, s()),
    set: (k, v) => set(k, v, s()),
    del: (k) => del(k, s()),
    // No IndexedDB (private mode, old browser, tests): nothing was ever stored.
    keys: async () => (typeof indexedDB === 'undefined' ? [] : (await idbKeys(s())).map(String)),
  };
}

export interface PhotoStore {
  /** Stores a photo for a user and work order; the returned id is the queue's `localId`. */
  put(userId: string, woId: string, blob: Blob): Promise<string>;
  /** Reads one of the user's photos. An id that is not this user's is refused. */
  read(userId: string, localId: string): Promise<Blob>;
  remove(userId: string, localId: string): Promise<void>;
  removeForWorkOrder(userId: string, woId: string): Promise<void>;
  /** Sign-out (FR-8.1): every photo of the user. */
  removeAll(userId: string): Promise<void>;
}

const enc = encodeURIComponent;

export function createPhotoStore(kv: KeyValue = idbKeyValue()): PhotoStore {
  // `encodeURIComponent` turns ':' into '%3A', so a user id can never contain the separator.
  const userPrefix = (userId: string) => `photo:${enc(userId)}:`;
  /** A queued or stored id from another user's session (stale tab, edited storage) is never touched. */
  const own = (userId: string, localId: string) => {
    if (!localId.startsWith(userPrefix(userId)))
      throw new Error('Photo does not belong to this user');
  };
  const removeWhere = async (prefix: string) => {
    const all = await kv.keys();
    await Promise.all(all.filter((k) => k.startsWith(prefix)).map((k) => kv.del(k)));
  };
  return {
    async put(userId, woId, blob) {
      const id = `${userPrefix(userId)}${enc(woId)}:${crypto.randomUUID()}`;
      await kv.set(id, blob);
      return id;
    },
    async read(userId, localId) {
      own(userId, localId);
      const blob = await kv.get(localId);
      if (!blob) throw new Error('Stored photo is missing');
      return blob;
    },
    async remove(userId, localId) {
      own(userId, localId);
      await kv.del(localId);
    },
    removeForWorkOrder: (userId, woId) => removeWhere(`${userPrefix(userId)}${enc(woId)}:`),
    removeAll: (userId) => removeWhere(userPrefix(userId)),
  };
}

let shared: PhotoStore | null = null;
/** The one photo store of this tab. */
export function getPhotoStore(): PhotoStore {
  return (shared ??= createPhotoStore());
}
export function resetPhotoStoreForTests(next: PhotoStore | null = null): void {
  shared = next;
}
