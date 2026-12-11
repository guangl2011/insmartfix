'use client';
import { useMe } from '../shell';
import { useLiveQueue, type LiveQueueDeps } from './liveQueue';

/**
 * Keeps the offline queue running on every signed-in screen, so a completion saved offline is sent
 * when the connection returns even after the contractor has left the form (FR-7.3, D3).
 */
export function QueueRunner({ deps }: { deps?: LiveQueueDeps }) {
  useLiveQueue(useMe().user_id, deps);
  return null;
}
