import { describe, expect, it } from 'vitest';
import { createApiClient } from '@insmartfix/contracts';
import { createQueueTransport } from './queue';
import type { PhotoStore } from './photos';

const WO = '00000000-0000-4000-8000-000000000504';
const KEY = 'key-00000001';

function setup(respond: (r: Request) => Response | Promise<Response>, blob?: Blob | Error) {
  const seen: Request[] = [];
  const api = createApiClient({
    baseUrl: 'http://app.test/api',
    fetch: async (r) => (seen.push(r.clone()), respond(r)),
  });
  const photos = {
    read: async () => {
      if (blob instanceof Error) throw blob;
      return blob ?? new Blob(['jpg'], { type: 'image/jpeg' });
    },
  } as unknown as PhotoStore;
  return { t: createQueueTransport(api, photos, 'u1'), seen };
}

const envelope = (status: number, code: string) =>
  Response.json({ error: { code, message: 'no' }, server_time: 'x' }, { status });

describe('queue transport (same-origin BFF)', () => {
  it('uploads a photo as multipart with its own Idempotency-Key and no auth or contractor', async () => {
    const { t, seen } = setup(() => Response.json({ photo_id: 'p1' }, { status: 201 }));
    await expect(t.uploadPhoto({ woId: WO, localId: 'l', idempotencyKey: KEY })).resolves.toEqual({
      photo_id: 'p1',
    });
    const r = seen[0]!;
    expect(new URL(r.url).pathname).toBe(`/api/v1/workorders/${WO}/photos`);
    expect(r.headers.get('content-type')).toMatch(/^multipart\/form-data; boundary=/);
    expect(r.headers.get('idempotency-key')).toBe(KEY);
    expect(r.headers.has('authorization')).toBe(false);
  });

  it('uploads a picked PNG as it is (FR-7.3, T-PHOTO-2)', async () => {
    const png = setup(
      () => Response.json({ photo_id: 'p1' }),
      new Blob(['x'], { type: 'image/png' }),
    );
    await expect(
      png.t.uploadPhoto({ woId: WO, localId: 'l', idempotencyKey: KEY }),
    ).resolves.toEqual({ photo_id: 'p1' });
    expect(png.seen).toHaveLength(1);
  });

  it('dead-letters a photo that is not a sane JPEG or PNG (415) or is gone from the device (410)', async () => {
    const png = setup(() => Response.json({}), new Blob(['x'], { type: 'image/gif' }));
    await expect(
      png.t.uploadPhoto({ woId: WO, localId: 'l', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ status: 415 });
    expect(png.seen).toHaveLength(0);
    const gone = setup(() => Response.json({}), new Error('missing'));
    await expect(
      gone.t.uploadPhoto({ woId: WO, localId: 'l', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ status: 410 });
  });

  it('carries the HTTP status and error code of a rejected photo or completion', async () => {
    const a = setup(() => envelope(413, 'PAYLOAD_TOO_LARGE'));
    await expect(
      a.t.uploadPhoto({ woId: WO, localId: 'l', idempotencyKey: KEY }),
    ).rejects.toMatchObject({ status: 413 });
    const b = setup(() => envelope(409, 'ALREADY_COMPLETED'));
    await expect(
      b.t.complete({ woId: WO, body: {} as never, idempotencyKey: KEY }),
    ).rejects.toMatchObject({ status: 409, code: 'ALREADY_COMPLETED' });
  });

  it('M1: a 403 or 404 means another session is signed in, so it pauses as 401 and is never dead-lettered', async () => {
    for (const status of [403, 404]) {
      const a = setup(() => envelope(status, 'FORBIDDEN'));
      await expect(
        a.t.complete({ woId: WO, body: {} as never, idempotencyKey: KEY }),
      ).rejects.toMatchObject({ status: 401 });
      const b = setup(() => envelope(status, 'NOT_FOUND'));
      await expect(
        b.t.uploadPhoto({ woId: WO, localId: 'l', idempotencyKey: KEY }),
      ).rejects.toMatchObject({ status: 401 });
    }
  });

  it('posts the completion body unchanged with the key, and no contractor_id anywhere', async () => {
    const { t, seen } = setup(() =>
      Response.json({ calibration_label: 'MATCH', record_updated: true, server_time: 'x' }),
    );
    const body = {
      failure_code: 'RTU-FAN',
      actual_fault_matched: true,
      parts_used: [],
      labor_hours: 1,
      technician_id: 'Marco',
      photo_ids: [],
    };
    await t.complete({ woId: WO, body, idempotencyKey: KEY });
    const r = seen[0]!;
    expect(new URL(r.url).pathname).toBe(`/api/v1/workorders/${WO}/complete`);
    expect(r.headers.get('idempotency-key')).toBe(KEY);
    expect(await r.json()).toEqual(body);
    expect(r.url).not.toMatch(/contractor/);
  });
});
