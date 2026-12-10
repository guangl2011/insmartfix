/**
 * The session lives ONLY in the OS keychain / keystore via expo-secure-store (FR-1.3, T-AUTH-5):
 * never AsyncStorage, never logs. `THIS_DEVICE_ONLY` keeps it out of backups and device transfer.
 */
import * as SecureStore from 'expo-secure-store';
import type { components } from '@insmartfix/contracts';

export type UserProfile = components['schemas']['UserProfile'];

export interface StoredSession {
  access_token: string;
  /** ISO-8601; the session is treated as signed out after this instant. */
  expires_at: string;
  user: UserProfile;
}

export const SESSION_KEY = 'ifx.session';
/** Set when a keychain delete failed; the next launch retries it before trusting any session. */
export const PENDING_CLEAR_KEY = 'ifx.session.pending-clear';
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export interface TokenStore {
  load(): Promise<StoredSession | null>;
  save(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
}

function isSession(v: unknown): v is StoredSession {
  const s = v as Partial<StoredSession> | null;
  return (
    !!s &&
    typeof s.access_token === 'string' &&
    typeof s.expires_at === 'string' &&
    typeof s.user === 'object' &&
    s.user !== null &&
    typeof s.user.user_id === 'string'
  );
}

export function createSecureTokenStore(store: typeof SecureStore = SecureStore): TokenStore {
  const deleteSession = async () => {
    try {
      await store.deleteItemAsync(SESSION_KEY, OPTIONS);
    } catch (e) {
      // Remember that a token may still be on the device so the next launch retries (never trust it).
      await store.setItemAsync(PENDING_CLEAR_KEY, '1', OPTIONS).catch(() => {});
      throw e;
    }
    await store.deleteItemAsync(PENDING_CLEAR_KEY, OPTIONS).catch(() => {});
  };
  return {
    async load() {
      // Fail closed: if the flag cannot be read, assume a clear is pending and do not restore.
      let pending: string | null = '1';
      try {
        pending = await store.getItemAsync(PENDING_CLEAR_KEY, OPTIONS);
      } catch {
        pending = '1';
      }
      if (pending) {
        // An earlier sign-out did not finish: finish it, and do not restore the session.
        await deleteSession().catch(() => {});
        return null;
      }
      const raw = await store.getItemAsync(SESSION_KEY, OPTIONS);
      if (!raw) return null;
      try {
        const parsed: unknown = JSON.parse(raw);
        return isSession(parsed) ? parsed : null;
      } catch {
        return null;
      }
    },
    async save(session) {
      await store.setItemAsync(SESSION_KEY, JSON.stringify(session), OPTIONS);
      // A fresh session supersedes any failed earlier clear (else the next launch would delete it).
      await store.deleteItemAsync(PENDING_CLEAR_KEY, OPTIONS).catch(() => {});
    },
    /** Rejects if the keychain delete failed (a pending-clear flag is then kept for next launch). */
    clear: deleteSession,
  };
}

/** True while the token is still within its `expires_at` (device clock; the server is final). */
export function isUnexpired(session: StoredSession, nowMs: number): boolean {
  const t = Date.parse(session.expires_at);
  return Number.isFinite(t) && t > nowMs;
}
