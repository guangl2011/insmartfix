/**
 * The last good work-order detail, kept on the device so a contractor with no signal still sees
 * the briefing they loaded (FR-3.8, T-WO-6). Keyed by user so another account on the same browser
 * never sees it; cleared with the rest of a user's local data on sign-out (M4-T11).
 */
import type { StoragePort } from '@insmartfix/core';
import type { WorkOrderDetail } from '@insmartfix/contracts';

export const detailCachePrefix = (userId: string) => `ifx:wo:${encodeURIComponent(userId)}:`;
const keyFor = (userId: string, woId: string) =>
  `${detailCachePrefix(userId)}${encodeURIComponent(woId)}`;

export async function readCachedDetail(
  storage: StoragePort,
  userId: string,
  woId: string,
): Promise<WorkOrderDetail | null> {
  try {
    const raw = await storage.get(keyFor(userId, woId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { detail?: WorkOrderDetail };
    return parsed.detail && parsed.detail.wo_id === woId ? parsed.detail : null;
  } catch {
    return null;
  }
}

export async function writeCachedDetail(
  storage: StoragePort,
  userId: string,
  detail: WorkOrderDetail,
): Promise<void> {
  try {
    await storage.set(keyFor(userId, detail.wo_id), JSON.stringify({ detail }));
  } catch {
    // Storage full or blocked: the screen works without the cache.
  }
}
