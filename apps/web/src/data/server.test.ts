// @vitest-environment node
import { createMockApi } from '@insmartfix/contracts/mocks';
import { setupServer } from 'msw/node';
import { fetchMe, fetchSchedule, fetchWorkOrder } from './server';
import type { Upstream } from '../server/upstream';

const API = 'http://api.test';
const server = setupServer(...createMockApi({ baseUrl: API }).handlers);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

const upstream = async (): Promise<Upstream> => ({
  baseUrl: API,
  fetch: (i, init) => fetch(i, init),
});

describe('fetchMe (server components resolve GET /me)', () => {
  it('returns the signed-in user for a valid token', async () => {
    const res = await fetchMe('mock.00000000-0000-4000-8000-000000000300.0', { upstream });
    expect(res).toMatchObject({ kind: 'ok', me: { role: 'contractor' } });
  });

  it('is unauthenticated with no token or a rejected token', async () => {
    expect(await fetchMe(null, { upstream })).toEqual({ kind: 'unauthenticated' });
    expect(await fetchMe('mock.nobody.0', { upstream })).toEqual({ kind: 'unauthenticated' });
  });

  it('is an error (not a sign-out) when the API is unreachable', async () => {
    const down = async (): Promise<Upstream> => ({
      baseUrl: API,
      fetch: () => Promise.reject(new TypeError('down')),
    });
    expect(await fetchMe('tok', { upstream: down })).toEqual({ kind: 'error' });
  });

  it('is an error on a 5xx', async () => {
    const boom = async (): Promise<Upstream> => ({
      baseUrl: API,
      fetch: async () =>
        Response.json({ error: { code: 'INTERNAL', message: 'x' } }, { status: 500 }),
    });
    expect(await fetchMe('tok', { upstream: boom })).toEqual({ kind: 'error' });
  });
});

describe('fetchSchedule (FR-2.1)', () => {
  const token = 'mock.00000000-0000-4000-8000-000000000300.0';

  it('returns the contractor schedule with server_time', async () => {
    const res = await fetchSchedule(token, { upstream });
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.schedule.offers.length).toBeGreaterThan(0);
      expect(typeof res.schedule.server_time).toBe('string');
    }
  });

  it('is unauthenticated without a usable token, and an error when the API is down', async () => {
    expect(await fetchSchedule(null, { upstream })).toEqual({ kind: 'unauthenticated' });
    expect(await fetchSchedule('mock.nobody.0', { upstream })).toEqual({ kind: 'unauthenticated' });
    const down = async (): Promise<Upstream> => ({
      baseUrl: API,
      fetch: () => Promise.reject(new TypeError('down')),
    });
    expect(await fetchSchedule(token, { upstream: down })).toEqual({ kind: 'error' });
  });
});

describe('fetchWorkOrder (FR-3.1)', () => {
  const token = 'mock.00000000-0000-4000-8000-000000000300.0';
  const WO = '00000000-0000-4000-8000-000000000500';

  it('returns the detail with its decision and packet for an offer of this contractor', async () => {
    const res = await fetchWorkOrder(token, WO, { upstream });
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') expect(res.detail.wo_id).toBe(WO);
  });

  it("is gone for a work order that is not this contractor's (never another contractor's data)", async () => {
    const other = '00000000-0000-4000-8000-000000000507'; // Zed's offer in another tenant
    expect((await fetchWorkOrder(token, other, { upstream })).kind).toBe('gone');
    expect(
      (await fetchWorkOrder(token, '00000000-0000-4000-8000-0000000fffff', { upstream })).kind,
    ).toBe('gone');
  });

  it('is unauthenticated without a usable token, and an error when the API is down', async () => {
    expect(await fetchWorkOrder(null, WO, { upstream })).toEqual({ kind: 'unauthenticated' });
    expect(await fetchWorkOrder('mock.nobody.0', WO, { upstream })).toEqual({
      kind: 'unauthenticated',
    });
    const down = async (): Promise<Upstream> => ({
      baseUrl: API,
      fetch: () => Promise.reject(new TypeError('down')),
    });
    expect(await fetchWorkOrder(token, WO, { upstream: down })).toEqual({ kind: 'error' });
  });
});
