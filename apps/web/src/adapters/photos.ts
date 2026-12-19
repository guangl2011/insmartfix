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
  constructor(readonly reason: PhotoErrorReason) {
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
 * Waits for an `<img>` to be usable. `decode()` is the modern path, but WebKit can reject it for an
 * image that does load, so a rejection falls back to the load/error events.
 */
async function settleImage(img: HTMLImageElement): Promise<void> {
  try {
    await img.decode();
    return;
  } catch {
    // fall through to the events
  }
  if (img.complete && img.naturalWidth > 0) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Image load timed out')), 2_000);
    img.onload = () => (clearTimeout(timer), resolve());
    img.onerror = () => (clearTimeout(timer), reject(new Error('Image load failed')));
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
        await settleImage(img);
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

/** The picked file's bytes as a plain in-memory Blob of the same type. */
async function readBytes(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
    reader.readAsArrayBuffer(file);
  });
}

async function snapshot(file: Blob): Promise<Blob> {
  try {
    return new Blob([await readBytes(file)], { type: file.type });
  } catch {
    return file;
  }
}

/** Draws `source` on a 1 px canvas and encodes it, so an undrawable source fails early. */
function probe(source: unknown): void {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) return; // nothing to probe with; `encode` reports a missing canvas itself
  ctx.drawImage(source as CanvasImageSource, 0, 0, 1, 1);
  dataUrlToBlob(canvas.toDataURL('image/jpeg', PHOTO_QUALITY));
}

/** Real browser: `createImageBitmap` (honours EXIF orientation) + canvas JPEG. */
export const browserImageDeps: ImageDeps = {
  async decode(picked) {
    // A picked File is a lazy, file-backed blob. WebKit reads those through its network layer, which
    // is unavailable while the device is offline (the photo is picked in the field). Copy the bytes
    // into an in-memory Blob once and decode that.
    const file = await snapshot(picked);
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
        const decoded = await attempt();
        // A decoder can succeed yet hand back something the canvas cannot draw or encode (WebKit):
        // prove it on a 1 px canvas, and move on to the next strategy if it does not.
        try {
          probe(decoded.source);
        } catch (e) {
          decoded.close();
          throw e;
        }
        return decoded;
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

/**
 * Whether the leading bytes are a JPEG or PNG signature (the declared type alone is not trusted).
 * `null` when the bytes cannot be read at all: WebKit reads a file-backed pick through its network
 * layer, so with the device offline the read fails (NotReadableError) although the file is fine.
 */
async function sniffJpegOrPng(file: Blob): Promise<boolean | null> {
  try {
    const b = new Uint8Array(await readBytes(file.slice(0, 8)));
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v);
    return png || (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff);
  } catch {
    return null;
  }
}

/** Validates, decodes and re-encodes one picked file as a JPEG of at most 2048 px. */
export async function preparePhoto(file: Blob, deps: ImageDeps = browserImageDeps): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new PhotoError('type');
  if (file.size === 0) throw new PhotoError('empty');
  if (file.size > MAX_INPUT_BYTES) throw new PhotoError('too_large');
  // If no decoder or encoder in this engine can process the file (WebKit: offline blob reads, a
  // canvas that draws but will not encode), a JPEG or PNG already within the server's limit is
  // sent as picked: the server validates it, strips all metadata and re-encodes. Anything else
  // (HEIC, a corrupt file) is refused.
  const asPicked = async (): Promise<Blob> => {
    if (file.size > MAX_PHOTO_BYTES) throw new PhotoError('decode');
    const sniffed = await sniffJpegOrPng(file);
    if (sniffed) return file;
    // Unreadable now (offline WebKit): keep the picked file itself, unread, if it is declared as a
    // JPEG or PNG. It is read when the queue uploads it, and the server validates the bytes.
    if (sniffed === null && /^image\/(jpeg|png)$/.test(file.type)) return file;
    throw new PhotoError('decode');
  };
  let decoded: Decoded;
  try {
    decoded = await deps.decode(file);
  } catch {
    return asPicked();
  }
  try {
    const { width, height } = fitWithin(decoded.width, decoded.height);
    const out = await deps.encode(decoded.source, width, height);
    if (out.size === 0) throw new PhotoError('decode');
    if (out.size > MAX_PHOTO_BYTES) throw new PhotoError('too_large');
    return out;
  } catch (e) {
    // A resize that is too big stays refused; any other failure to re-encode falls back.
    if (e instanceof PhotoError && e.reason === 'too_large') throw e;
    return asPicked();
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
  /**
   * Photos IndexedDB could not take yet. WebKit copies a picked file into IndexedDB by reading it
   * through the network layer, which fails while the device is offline (NotReadableError). The file
   * is kept in memory for this tab, served to the queue from there, and written to IndexedDB once
   * the device is back online.
   */
  const pending = new Map<string, Blob>();
  const persist = async () => {
    for (const [id, blob] of [...pending]) {
      try {
        await kv.set(id, blob);
        pending.delete(id);
      } catch {
        // still unreadable: stays in memory, tried again on the next online event
      }
    }
  };
  if (typeof window !== 'undefined') window.addEventListener('online', () => void persist());
  const removeWhere = async (prefix: string) => {
    for (const id of [...pending.keys()]) if (id.startsWith(prefix)) pending.delete(id);
    const all = await kv.keys();
    await Promise.all(all.filter((k) => k.startsWith(prefix)).map((k) => kv.del(k)));
  };
  return {
    async put(userId, woId, blob) {
      const id = `${userPrefix(userId)}${enc(woId)}:${crypto.randomUUID()}`;
      try {
        await kv.set(id, blob);
      } catch {
        // The photo is still uploaded from memory in this tab; it is written to IndexedDB later.
        pending.set(id, blob);
      }
      return id;
    },
    async read(userId, localId) {
      own(userId, localId);
      const blob = pending.get(localId) ?? (await kv.get(localId));
      if (!blob) throw new Error('Stored photo is missing');
      return blob;
    },
    async remove(userId, localId) {
      own(userId, localId);
      pending.delete(localId);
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
