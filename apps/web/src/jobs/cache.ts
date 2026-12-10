/**
 * The last good work-order detail, kept on the device so a contractor with no signal still sees
 * the briefing they loaded (FR-3.8, T-WO-6). Keyed by user so another account on the same browser
 * never sees it. At most {@link MAX_CACHED_JOBS} jobs are kept per user; the oldest is evicted.
 *
 * TODO(M4-T11, release-blocking for G2): sign-out MUST clear `detailCachePrefix(userId)` (this
 * cache holds asset and maintenance data) and the real logout path must be verified to do it.
 */
import type { StoragePort } from '@insmartfix/core';
import type { WorkOrderDetail } from '@insmartfix/contracts';

export const MAX_CACHED_JOBS = 20;

export const detailCachePrefix = (userId: string) => `ifx:wo:${encodeURIComponent(userId)}:`;
const keyFor = (userId: string, woId: string) =>
  `${detailCachePrefix(userId)}${encodeURIComponent(woId)}`;

interface Entry {
  savedAt: number;
  detail: WorkOrderDetail;
}

/** A minimal shape guard: cached JSON is untrusted (older build, edited, truncated). */
function isDetail(v: unknown, woId?: string): v is WorkOrderDetail {
  if (typeof v !== 'object' || v === null) return false;
  const d = v as Record<string, unknown>;
  const obj = (x: unknown) => typeof x === 'object' && x !== null;
  return (
    typeof d.wo_id === 'string' &&
    (woId === undefined || d.wo_id === woId) &&
    typeof d.server_time === 'string' &&
    typeof d.symptom === 'string' &&
    typeof d.dispatch_state === 'string' &&
    obj(d.asset) &&
    typeof (d.asset as Record<string, unknown>).name === 'string' &&
    obj(d.site) &&
    typeof d.pre_diagnostic_available === 'boolean'
  );
}

function parse(raw: string | null, woId?: string): Entry | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as { savedAt?: unknown; detail?: unknown };
    return isDetail(p.detail, woId)
      ? { savedAt: typeof p.savedAt === 'number' ? p.savedAt : 0, detail: p.detail }
      : null;
  } catch {
    return null;
  }
}

export async function readCachedDetail(
  storage: StoragePort,
  userId: string,
  woId: string,
): Promise<WorkOrderDetail | null> {
  try {
    return parse(await storage.get(keyFor(userId, woId)), woId)?.detail ?? null;
  } catch {
    return null;
  }
}

export async function writeCachedDetail(
  storage: StoragePort,
  userId: string,
  detail: WorkOrderDetail,
  now: number = Date.now(),
): Promise<void> {
  try {
    await storage.set(keyFor(userId, detail.wo_id), JSON.stringify({ savedAt: now, detail }));
    const keys = await storage.keys(detailCachePrefix(userId));
    if (keys.length <= MAX_CACHED_JOBS) return;
    const entries = await Promise.all(
      keys.map(async (key) => ({ key, savedAt: parse(await storage.get(key))?.savedAt ?? -1 })),
    );
    // Oldest first; unreadable entries (-1) go first.
    entries.sort((a, b) => a.savedAt - b.savedAt);
    const keep = keyFor(userId, detail.wo_id);
    const evict = entries.filter((e) => e.key !== keep).slice(0, entries.length - MAX_CACHED_JOBS);
    for (const { key } of evict) await storage.delete(key);
  } catch {
    // Storage full or blocked: the screen works without the cache.
  }
}
