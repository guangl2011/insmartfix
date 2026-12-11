import { createApiClient } from '@insmartfix/contracts';
import { createQueueTransport } from './transport';
import type { PhotoStore } from '../adapters';

const store = (blob: Blob | null): PhotoStore => ({
  put: async () => {},
  get: async () => blob,
  remove: async () => {},
  removeJob: async () => {},
  removeAll: async () => {},
});
const jpeg = (n = 3) => new Blob([new Uint8Array(n)], { type: 'image/jpeg' });
const WO = '00000000-0000-4000-8000-000000000504';

function transport(res: () => Response, blob: Blob | null = jpeg()) {
  const seen: Request[] = [];
  const api = createApiClient({
    baseUrl: 'http://app.test/api',
    fetch: async (r) => (seen.push(r), res()),
  });
  return { t: createQueueTransport(api, store(blob), 'u1'), seen };
}

describe('the queue transport over the BFF', () => {
  it('uploads a stored photo as multipart with its own key', async () => {
    const { t, seen } = transport(() => Response.json({ photo_id: 'ph1' }));
    expect(await t.uploadPhoto({ woId: WO, localId: 'p', idempotencyKey: 'key-0000001' })).toEqual({
      photo_id: 'ph1',
    });
    expect(new URL(seen[0]!.url).pathname).toBe(`/api/v1/workorders/${WO}/photos`);
    expect(seen[0]!.headers.get('idempotency-key')).toBe('key-0000001');
    expect(seen[0]!.headers.get('content-type')).toMatch(/multipart\/form-data/);
  });

  it('a missing file is a non-retryable 410 and an unsuitable one a 415', async () => {
    const gone = transport(() => Response.json({}), null).t;
    await expect(
      gone.uploadPhoto({ woId: WO, localId: 'p', idempotencyKey: 'key-0000001' }),
    ).rejects.toMatchObject({ status: 410 });
    const png = transport(
      () => Response.json({}),
      new Blob([new Uint8Array(3)], { type: 'image/png' }),
    ).t;
    await expect(
      png.uploadPhoto({ woId: WO, localId: 'p', idempotencyKey: 'key-0000001' }),
    ).rejects.toMatchObject({ status: 415 });
  });

  it('an upload the server refuses throws its status and code', async () => {
    const { t } = transport(() =>
      Response.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'big' } }, { status: 413 }),
    );
    await expect(
      t.uploadPhoto({ woId: WO, localId: 'p', idempotencyKey: 'key-0000001' }),
    ).rejects.toMatchObject({ status: 413, code: 'PAYLOAD_TOO_LARGE' });
  });

  it('sends the completion with its key and maps errors to a status', async () => {
    const ok = transport(() =>
      Response.json({ calibration_label: 'Updated', record_updated: true, server_time: 'x' }),
    );
    const body = {
      failure_code: 'A',
      actual_fault_matched: true,
      parts_used: [],
      labor_hours: 1,
      technician_id: 'Marco',
      photo_ids: [],
    };
    expect(await ok.t.complete({ woId: WO, body, idempotencyKey: 'key-0000002' })).toEqual({
      calibration_label: 'Updated',
      record_updated: true,
    });
    expect(ok.seen[0]!.headers.get('idempotency-key')).toBe('key-0000002');
    const bad = transport(() =>
      Response.json({ error: { code: 'ALREADY_COMPLETED', message: 'done' } }, { status: 409 }),
    );
    await expect(
      bad.t.complete({ woId: WO, body, idempotencyKey: 'key-0000002' }),
    ).rejects.toMatchObject({ status: 409, code: 'ALREADY_COMPLETED' });
  });
});
