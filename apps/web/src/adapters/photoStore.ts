/**
 * Completion photos waiting to upload (FR-7.7), kept in IndexedDB so they survive a reload while
 * offline. Keys carry the user id so sign-out can remove exactly one user's photos (FR-8.1). Every
 * call is guarded: IndexedDB can be absent (private mode, old browser) or full.
 */
export interface PhotoStore {
  put(userId: string, woId: string, localId: string, blob: Blob): Promise<void>;
  get(userId: string, woId: string, localId: string): Promise<Blob | null>;
  remove(userId: string, woId: string, localId: string): Promise<void>;
  /** Deletes the photos of one job (its completion was confirmed). */
  removeJob(userId: string, woId: string): Promise<void>;
  /** Deletes every stored photo of the user (sign-out). */
  removeAll(userId: string): Promise<void>;
}

const DB = 'insmartfix-photos';
const STORE = 'photos';
const prefix = (userId: string) => `${encodeURIComponent(userId)}:`;
const jobPrefix = (userId: string, woId: string) => `${prefix(userId)}${encodeURIComponent(woId)}:`;
const keyOf = (userId: string, woId: string, localId: string) =>
  `${jobPrefix(userId, woId)}${encodeURIComponent(localId)}`;

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export function createIdbPhotoStore(
  factory: () => IDBFactory | undefined = () =>
    typeof indexedDB === 'undefined' ? undefined : indexedDB,
): PhotoStore {
  let opened: Promise<IDBDatabase> | null = null;
  const open = () => {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const f = factory();
      if (!f) return reject(new Error('IndexedDB is not available'));
      const req = f.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    }).catch((e: unknown) => {
      opened = null; // try again next time
      throw e;
    });
    return opened;
  };
  const store = async (mode: IDBTransactionMode) =>
    (await open()).transaction(STORE, mode).objectStore(STORE);

  async function removeWhere(startsWith: string) {
    const s = await store('readwrite');
    const keys = (await wrap(s.getAllKeys())) as IDBValidKey[];
    await Promise.all(
      keys
        .filter((k) => typeof k === 'string' && k.startsWith(startsWith))
        .map((k) => wrap(s.delete(k))),
    );
  }

  return {
    async put(userId, woId, localId, blob) {
      await wrap((await store('readwrite')).put(blob, keyOf(userId, woId, localId)));
    },
    async get(userId, woId, localId) {
      const v: unknown = await wrap((await store('readonly')).get(keyOf(userId, woId, localId)));
      return v instanceof Blob ? v : null;
    },
    async remove(userId, woId, localId) {
      await wrap((await store('readwrite')).delete(keyOf(userId, woId, localId)));
    },
    removeJob: (userId, woId) => removeWhere(jobPrefix(userId, woId)),
    removeAll: (userId) => removeWhere(prefix(userId)),
  };
}
