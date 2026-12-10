/** The offline queue's HTTP layer (FR-7.3, FR-7.7): photos then completion, each with its own key. */
import { apiErrorInfo, type ApiClient } from '@insmartfix/contracts';
import type { QueueTransport } from '@insmartfix/core';
import type { PhotoPort } from '../completion/photos';

/** Error shape the core queue understands: a numeric `status` for an HTTP answer. */
function httpError(status: number, error: unknown): Error & { status: number; code?: string } {
  const info = apiErrorInfo(error);
  return Object.assign(new Error(info.message ?? `HTTP ${status}`), {
    status,
    ...(info.code ? { code: info.code } : {}),
  });
}

export function createQueueTransport(api: ApiClient, photos: PhotoPort): QueueTransport {
  return {
    async uploadPhoto({ woId, localId, idempotencyKey }) {
      const form = new FormData();
      form.append('file', await photos.read(localId), 'photo.jpg');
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
