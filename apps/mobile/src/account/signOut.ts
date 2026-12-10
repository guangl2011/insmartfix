/**
 * Full sign-out (FR-8.1, D11, T-AUTH-13, T-ACCT-1). Order matters:
 *  1. `POST /v1/auth/logout` while the token is still held (best effort: offline or a network
 *     error must never trap the user signed in; it runs even if the local clear later fails);
 *  2. clear the local session (secure store);
 *  3. wipe this user's drafts and offline queue.
 * Steps 2 and 3 run regardless of step 1's outcome, and 3 regardless of 2's.
 */
import { createDraftStore, queueKey, type StoragePort } from '@insmartfix/core';
import type { ApiClient } from '@insmartfix/contracts';
import type { ClearResult } from '../auth';
import { detailCachePrefix } from '../detail/useWorkOrder';

export interface SignOutDeps {
  api: ApiClient;
  storage: StoragePort;
  userId: string;
  clearLocalSession: () => Promise<ClearResult>;
  /**
   * Called before the logout POST: pause queue flushing so nothing is sent mid sign-out. Wire to
   * the live OfflineQueue when it exists (M5-T8/T9).
   */
  pauseSync?: () => void;
  /** Wipes LIVE queue / draft-store instances (`queue.clearAll()`, `drafts.clearAllForUser()`). */
  wipeLive?: () => Promise<void>;
}

export interface SignOutResult {
  /** The server confirmed revocation (false when offline / failed; the token still expires). */
  revoked: boolean;
  /** The keychain delete succeeded (else it is retried on next launch). */
  cleared: boolean;
}

/** Number of unfinished completion drafts on this device for the user (the warning, FR-8.1). */
export async function countUnsentDrafts(storage: StoragePort, userId: string): Promise<number> {
  const store = createDraftStore(storage);
  try {
    return (await store.listUnsent(userId)).length;
  } finally {
    await store.dispose();
  }
}

export async function wipeUserData(storage: StoragePort, userId: string): Promise<void> {
  const store = createDraftStore(storage);
  try {
    await store.clearAllForUser(userId);
  } finally {
    await store.dispose();
  }
  // The queue key and any `:corrupt:` copies beside it.
  // The cached work orders (packets) of this user (FR-3.8).
  for (const k of await storage.keys(detailCachePrefix(userId))) await storage.delete(k);
  // Exact key plus `:`-suffixed copies. A bare prefix would also match another user's key
  // (`queue:u1` vs `queue:u10`).
  const base = queueKey(userId);
  await storage.delete(base);
  for (const k of await storage.keys(`${base}:`)) await storage.delete(k);
}

export async function signOut(deps: SignOutDeps): Promise<SignOutResult> {
  let revoked = false;
  deps.pauseSync?.();
  try {
    const res = await deps.api.POST('/v1/auth/logout');
    // A 401 means the token is already invalid, which is what logout wanted.
    revoked = res.response.ok || res.response.status === 401;
  } catch {
    revoked = false;
  }
  const cleared = await deps.clearLocalSession();
  await deps.wipeLive?.().catch(() => {});
  await wipeUserData(deps.storage, deps.userId).catch(() => {});
  return { revoked, cleared: cleared.ok };
}
