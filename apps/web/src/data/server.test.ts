// @vitest-environment node
import { createMockApi } from '@insmartfix/contracts/mocks';
import { setupServer } from 'msw/node';
import { fetchMe } from './server';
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
