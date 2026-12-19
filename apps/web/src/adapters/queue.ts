/**
 * The offline queue's HTTP layer on the web (FR-7.3, FR-7.7): photos then the completion, each with
 * its own Idempotency-Key, through the same-origin BFF. The browser sends no token and no
 * `contractor_id`; the BFF injects the session (FR-1.2, FR-1.4). `technician_id` in the body is
 * the self-reported free text of FR-7.1, never an identity.
 */
import { apiErrorInfo, type ApiClient } from '@insmartfix/contracts';
import type { QueueTransport } from '@insmartfix/core';
import { MAX_PHOTO_BYTES, type PhotoStore } from './photos';

const REQUEST_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 70_000;

/**
 * The error shape the core queue understands: a numeric `status` for an HTTP answer.
 *
 * A 403 or 404 for a job the queue holds means this session is not the one that queued it (another
 * tab signed in as someone else, or the job moved), and dead-lettering would throw the report away.
 * They are reported as 401 instead, so the queue pauses with `auth_required` and keeps the item
 * (and its key) until the right user signs in. The error code is kept for the UI.
 */
function httpError(status: number, error: unknown): Error & { status: number; code?: string } {
  const info = apiErrorInfo(error);
  return Object.assign(new Error(info.message ?? `HTTP ${status}`), {
    status: status === 403 || status === 404 ? 401 : status,
    ...(info.code ? { code: info.code } : {}),
  });
}

export function createQueueTransport(
  api: ApiClient,
  photos: PhotoStore,
  userId: string,
  /** False once the queue is retired (sign-out, user switch): no further request may start. */
  isActive: () => boolean = () => true,
): QueueTransport {
  return {
    async uploadPhoto({ woId, localId, idempotencyKey }) {
      const blob = await photos.read(userId, localId).catch(() => {
        // The stored file is gone (cleared storage): not retryable, so the queue dead-letters it.
        throw Object.assign(new Error('Photo is no longer on this device'), { status: 410 });
      });
      // The read is async: the queue may have been retired meanwhile (a different user signed in).
      if (!isActive()) throw new Error('Queue stopped');
      // Client guard (the server re-checks): a JPEG or PNG of a sane size, else a non-retryable 415.
      // A PNG gets here when the engine could not re-encode the pick (see `preparePhoto`).
      if (!/^image\/(jpeg|png)$/.test(blob.type) || blob.size === 0 || blob.size > MAX_PHOTO_BYTES)
        throw Object.assign(new Error('Unsupported photo'), { status: 415 });
      const form = new FormData();
      form.append('file', blob, blob.type === 'image/png' ? 'photo.png' : 'photo.jpg');
      const res = await api.POST('/v1/workorders/{wo}/photos', {
        // A stalled connection must end in a retryable error, not an endless spinner.
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        params: { path: { wo: woId }, header: { 'Idempotency-Key': idempotencyKey } },
        body: form as never,
        bodySerializer: (b: unknown) => b as FormData,
      });
      const data = res.data as { photo_id?: string } | undefined;
      if (data?.photo_id) return { photo_id: data.photo_id };
      throw httpError(res.response.status, res.error);
    },
    async complete({ woId, body, idempotencyKey }) {
      const res = await api.POST('/v1/workorders/{wo}/complete', {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        params: { path: { wo: woId }, header: { 'Idempotency-Key': idempotencyKey } },
        body,
      });
      if (res.data) return { calibration_label: res.data.calibration_label, record_updated: true };
      throw httpError(res.response.status, res.error);
    },
  };
}
