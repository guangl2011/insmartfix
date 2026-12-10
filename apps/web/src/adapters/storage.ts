/** `localStorage` -> core StoragePort (plan §4). Every call is guarded: storage can be absent or full. */
import type { StoragePort } from '@insmartfix/core';

export function createLocalStorage(
  area: () => Storage | undefined = () =>
    typeof window === 'undefined' ? undefined : window.localStorage,
): StoragePort {
  const safe = <T>(fn: (s: Storage) => T, fallback: T): T => {
    try {
      const s = area();
      return s ? fn(s) : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    get: async (key) => safe((s) => s.getItem(key), null),
    set: async (key, value) => safe((s) => void s.setItem(key, value), undefined),
    delete: async (key) => safe((s) => void s.removeItem(key), undefined),
    keys: async (prefix) =>
      safe((s) => {
        const out: string[] = [];
        for (let i = 0; i < s.length; i++) {
          const k = s.key(i);
          if (k !== null && (!prefix || k.startsWith(prefix))) out.push(k);
        }
        return out;
      }, []),
  };
}
