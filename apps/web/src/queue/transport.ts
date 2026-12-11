/** The offline queue's HTTP layer over the same-origin BFF (FR-7.3, FR-7.7): photos, then completion. */
import { apiErrorInfo, type ApiClient } from '@insmartfix/contracts';
import type { QueueTransport } from '@insmartfix/core';
import { MAX_UPLOAD_BYTES, type PhotoStore } from '../adapters';

/** Error shape the core queue understands: a numeric `status` for an HTTP answer. */
function httpError(status: number, error: unknown): Error & { status: number; code?: string } {
  const info = apiErrorInfo(error);
  return Object.assign(new Error(info.message ?? `HTTP ${status}`), {
    status,
    ...(info.code ? { code: info.code } : {}),
  });
}

export function createQueueTransport(
  api: ApiClient,
  photos: PhotoStore,
  userId: string,
): QueueTransport {
  return {
    async uploadPhoto({ woId, localId, idempotencyKey }) {
      const blob = await photos.get(userId, woId, localId);
      // A missing or unsuitable file can never succeed: a non-retryable status dead-letters it
      // instead of retrying forever (the server re-checks type and size).
      if (!blob)
        throw Object.assign(new Error('Photo is no longer on this device'), { status: 410 });
      if (blob.type !== 'image/jpeg' || blob.size === 0 || blob.size > MAX_UPLOAD_BYTES)
        throw Object.assign(new Error('Unsupported photo'), { status: 415 });
      const form = new FormData();
      form.append('file', blob, 'photo.jpg');
      const res = await api.POST('/v1/workorders/{wo}/photos', {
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
        params: { path: { wo: woId }, header: { 'Idempotency-Key': idempotencyKey } },
        body,
      });
      if (res.data) return { calibration_label: res.data.calibration_label, record_updated: true };
      throw httpError(res.response.status, res.error);
    },
  };
}
