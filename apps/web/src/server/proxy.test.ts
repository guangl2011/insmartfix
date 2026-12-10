// @vitest-environment node
import { createMockApi, WO } from '@insmartfix/contracts/mocks';
import { setupServer } from 'msw/node';
import {
  handleLogin,
  handleLogout,
  handleProxy,
  MAX_BODY_BYTES,
  publicOrigin,
  readLimited,
} from './proxy';
import type { Upstream } from './upstream';

const ORIGIN = 'http://app.test';
const API = 'http://api.test';
const mock = createMockApi({ baseUrl: API });
const server = setupServer(...mock.handlers);
const seen: Request[] = [];

const upstream = async (): Promise<Upstream> => ({
  baseUrl: API,
  fetch: (input, init) => {
    const req = new Request(input as string, init);
    seen.push(req.clone());
    return fetch(req);
  },
});
const deps = { upstream, now: () => Date.parse('2026-12-10T00:00:00Z') };

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => seen.splice(0));

const same = { origin: ORIGIN, 'sec-fetch-site': 'same-origin' };
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...same, ...headers },
    body: JSON.stringify(body),
  });

async function login(email = 'marco@test.insmart.ai') {
  const res = await handleLogin(post('/api/auth/login', { email, password: 'pw' }), deps);
  const cookie = res.headers.get('set-cookie')!;
  seen.splice(0); // only requests after sign-in are under test
  return { res, cookie, token: cookie.split(';')[0]!.split('=')[1]! };
}
const authed = (path: string, token: string, init: RequestInit = {}) =>
  new Request(`${ORIGIN}${path}`, {
    ...init,
    headers: { cookie: `__Host-ifx_session=${token}`, ...same, ...(init.headers as object) },
  });

describe('POST /api/auth/login', () => {
  it('T-AUTH-4: sets the httpOnly Secure SameSite=Lax __Host- cookie and never returns the token', async () => {
    const { res, cookie, token } = await login();
    expect(res.status).toBe(200);
    expect(cookie).toMatch(/^__Host-ifx_session=mock\./);
    expect(cookie).toMatch(/; Path=\/; Max-Age=43200; HttpOnly; Secure; SameSite=Lax$/);
    const body = await res.text();
    expect(body).not.toContain(token);
    expect(body).not.toContain('access_token');
    expect(JSON.parse(body).user.name).toBe('Marco Rossi');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('passes bad credentials through as 401 with no cookie (T-AUTH-2)', async () => {
    const res = await handleLogin(
      post('/api/auth/login', { email: 'marco@test.insmart.ai', password: 'wrong-password' }),
      deps,
    );
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect((await res.json()).error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects a malformed body and a cross-origin post', async () => {
    expect((await handleLogin(post('/api/auth/login', { email: 1 }), deps)).status).toBe(422);
    const bad = new Request(`${ORIGIN}/api/auth/login`, {
      method: 'POST',
      body: 'nope',
      headers: same,
    });
    expect((await handleLogin(bad, deps)).status).toBe(422);
    const cross = post(
      '/api/auth/login',
      { email: 'a', password: 'b' },
      { origin: 'http://evil.test', 'sec-fetch-site': 'cross-site' },
    );
    const res = await handleLogin(cross, deps);
    expect(res.status).toBe(403);
    expect(seen).toHaveLength(0);
  });

  it('answers 502 when the API is unreachable (T-AUTH-3)', async () => {
    const down = async (): Promise<Upstream> => ({
      baseUrl: API,
      fetch: () => Promise.reject(new TypeError('down')),
    });
    const res = await handleLogin(post('/api/auth/login', { email: 'a', password: 'b' }), {
      upstream: down,
    });
    expect(res.status).toBe(502);
  });
});

describe('POST /api/auth/logout', () => {
  it('clears the cookie', () => {
    const res = handleLogout(post('/api/auth/logout', {}));
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).toMatch(/Max-Age=0/);
  });
  it('T-AUTH-17: refuses a cross-site logout', () => {
    const res = handleLogout(
      post('/api/auth/logout', {}, { origin: 'http://evil.test', 'sec-fetch-site': 'cross-site' }),
    );
    expect(res.status).toBe(403);
  });
});

describe('/api/v1 proxy', () => {
  it('injects the bearer token from the cookie and returns the schedule', async () => {
    const { token } = await login();
    const res = await handleProxy(authed('/api/v1/me/schedule', token), deps);
    expect(res.status).toBe(200);
    expect(seen[0]!.url).toBe(`${API}/v1/me/schedule`);
    expect(seen[0]!.headers.get('authorization')).toBe(`Bearer ${token}`);
    const body = await res.json();
    expect(body.offers.length).toBeGreaterThan(0);
  });

  it('T-AUTH-7: a client-sent contractor id or Authorization header never reaches the API', async () => {
    const { token } = await login();
    const res = await handleProxy(
      authed('/api/v1/me/schedule?contractor_id=00000000-0000-4000-8000-000000000c02', token, {
        headers: { authorization: 'Bearer forged', 'x-contractor-id': 'other' },
      }),
      deps,
    );
    expect(res.status).toBe(200);
    expect(seen[0]!.url).toBe(`${API}/v1/me/schedule`);
    expect(seen[0]!.headers.get('authorization')).toBe(`Bearer ${token}`);
    expect(seen[0]!.headers.get('x-contractor-id')).toBeNull();
    const direct = await handleProxy(
      authed('/api/v1/contractor/00000000-0000-4000-8000-000000000c02/schedule', token),
      deps,
    );
    expect(direct.status).toBe(404);
    expect(seen).toHaveLength(1);
  });

  it('401 without a session cookie, and the cookie is cleared', async () => {
    const res = await handleProxy(new Request(`${ORIGIN}/api/v1/me`), deps);
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toMatch(/Max-Age=0/);
    expect(seen).toHaveLength(0);
  });

  it('clears the cookie when the API rejects the token', async () => {
    const res = await handleProxy(authed('/api/v1/me', 'mock.nobody.0'), deps);
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toMatch(/Max-Age=0/);
  });

  it('T-AUTH-17: refuses traversal, encoded paths and /__test before any upstream call', async () => {
    const { token } = await login();
    for (const path of ['/api/v1/me/../healthz', '/api/v1/me%2fschedule', '/api/v1/__test/clock'])
      expect((await handleProxy(authed(path, token), deps)).status).toBeGreaterThanOrEqual(400);
    expect(seen).toHaveLength(0);
  });

  it('T-AUTH-17: a mutation needs a same-origin signal', async () => {
    const { token } = await login();
    const wo = WO.rtu12m;
    const cross = authed(`/api/v1/me/decline/${wo}`, token, {
      method: 'POST',
      headers: { origin: 'http://evil.test', 'sec-fetch-site': 'cross-site' },
    });
    expect((await handleProxy(cross, deps)).status).toBe(403);
    const none = new Request(`${ORIGIN}/api/v1/me/decline/${wo}`, {
      method: 'POST',
      headers: { cookie: `__Host-ifx_session=${token}` },
    });
    expect((await handleProxy(none, deps)).status).toBe(403);
    expect(seen).toHaveLength(0);
  });

  it('forwards a same-origin mutation with its idempotency key and passes upstream errors through', async () => {
    const { token } = await login();
    const wo = WO.rtu12m;
    const res = await handleProxy(
      authed(`/api/v1/me/accept/${wo}`, token, {
        method: 'POST',
        headers: { 'idempotency-key': 'retry-0001', 'x-evil': '1' },
      }),
      deps,
    );
    expect(seen[0]!.headers.get('idempotency-key')).toBe('retry-0001');
    expect(seen[0]!.headers.get('x-evil')).toBeNull();
    expect([200, 409]).toContain(res.status);
  });

  it('refuses an oversized body and answers 502 when the API is down', async () => {
    const { token } = await login();
    const wo = WO.rtu12m;
    const big = authed(`/api/v1/workorders/${wo}/photos`, token, {
      method: 'POST',
      headers: { 'content-length': String(MAX_BODY_BYTES + 1) },
    });
    expect((await handleProxy(big, deps)).status).toBe(413);
    const down = async (): Promise<Upstream> => ({
      baseUrl: API,
      fetch: () => Promise.reject(new TypeError('down')),
    });
    expect((await handleProxy(authed('/api/v1/me', token), { upstream: down })).status).toBe(502);
  });
});

describe('T-AUTH-17: body limits and public origin', () => {
  const stream = (chunks: number, size: number) =>
    new ReadableStream<Uint8Array>({
      pull(c) {
        if (chunks-- > 0) c.enqueue(new Uint8Array(size));
        else c.close();
      },
    });

  it('counts a chunked body as it streams and refuses it past the limit', async () => {
    const req = new Request(`${ORIGIN}/x`, {
      method: 'POST',
      body: stream(10, 1024),
      duplex: 'half',
    } as RequestInit);
    expect(await readLimited(req, 4096)).toBe('too-large');
    const ok = new Request(`${ORIGIN}/x`, {
      method: 'POST',
      body: stream(2, 1024),
      duplex: 'half',
    } as RequestInit);
    expect((await readLimited(ok, 4096)) as Uint8Array).toHaveLength(2048);
  });

  it('refuses a malformed Content-Length and accepts an empty body', async () => {
    const bad = new Request(`${ORIGIN}/x`, {
      method: 'POST',
      headers: { 'content-length': '12abc' },
      body: 'x',
    });
    expect(await readLimited(bad, 100)).toBe('invalid');
    expect(
      (await readLimited(new Request(`${ORIGIN}/x`, { method: 'POST' }), 100)) as Uint8Array,
    ).toHaveLength(0);
  });

  it('refuses an oversized login body', async () => {
    const res = await handleLogin(
      post('/api/auth/login', { email: 'a'.repeat(5000), password: 'b' }),
      deps,
    );
    expect(res.status).toBe(413);
  });

  it('never mints a cookie from a malformed upstream token', async () => {
    const odd = async (): Promise<Upstream> => ({
      baseUrl: API,
      fetch: async () => Response.json({ user: {}, expires_at: '2027-01-01T00:00:00Z' }),
    });
    const res = await handleLogin(post('/api/auth/login', { email: 'a', password: 'b' }), {
      upstream: odd,
    });
    expect(res.status).toBe(502);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('checks Origin against APP_ORIGIN when the server sits behind a TLS proxy', async () => {
    vi.stubEnv('APP_ORIGIN', 'https://app.example.test/');
    try {
      const ok = post('/api/auth/logout', {}, { origin: 'https://app.example.test' });
      expect(handleLogout(ok).status).toBe(204);
      expect(handleLogout(post('/api/auth/logout', {}, { origin: ORIGIN })).status).toBe(403);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('T-AUTH-8: login forwards the real client address', () => {
  it('sets X-Forwarded-For from the trusted hop and drops a client-supplied chain', async () => {
    vi.stubEnv('TRUSTED_PROXY_HOPS', '1');
    try {
      const req = post(
        '/api/auth/login',
        { email: 'marco@test.insmart.ai', password: 'pw' },
        {
          'x-forwarded-for': '6.6.6.6, 203.0.113.9',
        },
      );
      expect((await handleLogin(req, deps)).status).toBe(200);
      expect(seen.at(-1)!.headers.get('x-forwarded-for')).toBe('203.0.113.9');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('sends no X-Forwarded-For by default, even if the client sends one', async () => {
    const req = post(
      '/api/auth/login',
      { email: 'marco@test.insmart.ai', password: 'pw' },
      {
        'x-forwarded-for': '6.6.6.6',
      },
    );
    await handleLogin(req, deps);
    expect(seen.at(-1)!.headers.get('x-forwarded-for')).toBeNull();
  });
});

describe('L1: junk session cookies are refused before the body is read', () => {
  it('answers 401 for a non-JWT-shaped or oversized token and never touches the API', async () => {
    const wo = WO.rtu12m;
    for (const bad of ['tok', `${'a'.repeat(5000)}.b.c`]) {
      const res = await handleProxy(
        authed(`/api/v1/workorders/${wo}/photos`, bad, { method: 'POST', body: 'x' }),
        deps,
      );
      expect(res.status).toBe(401);
    }
    expect(seen).toHaveLength(0);
  });
});

describe('T-AUTH-17: the public origin behind the standalone image', () => {
  // The Docker image binds HOSTNAME=0.0.0.0, so Next reports that as the request URL's host.
  const standalone = (headers: Record<string, string>) =>
    new Request('http://0.0.0.0:3000/api/auth/logout', { method: 'POST', headers });

  it('uses the Host the browser sent, not the bind address, so real same-origin writes pass', () => {
    const res = handleLogout(
      standalone({
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        'sec-fetch-site': 'same-origin',
      }),
    );
    expect(res.status).toBe(204);
  });

  it('still refuses a cross-site Origin against the real Host', () => {
    const res = handleLogout(
      standalone({
        host: 'localhost:3000',
        origin: 'http://evil.test',
        'sec-fetch-site': 'cross-site',
      }),
    );
    expect(res.status).toBe(403);
    expect(
      handleLogout(standalone({ host: 'localhost:3000', origin: 'http://localhost:3001' })).status,
    ).toBe(403);
  });

  it('APP_ORIGIN wins, and a malformed Host falls back to the request URL', () => {
    const req = standalone({ host: 'localhost:3000' });
    expect(publicOrigin(req, { APP_ORIGIN: 'https://app.example.com/' } as never)).toBe(
      'https://app.example.com',
    );
    expect(publicOrigin(req, {} as never)).toBe('http://localhost:3000');
    expect(publicOrigin(standalone({ host: 'evil.test/x y' }), {} as never)).toBe(
      'http://0.0.0.0:3000',
    );
  });

  it('ignores X-Forwarded-Host and X-Forwarded-Proto: a client cannot choose the origin it is checked against', () => {
    const res = handleLogout(
      standalone({
        host: 'localhost:3000',
        'x-forwarded-host': 'evil.test',
        'x-forwarded-proto': 'https',
        origin: 'https://evil.test',
        'sec-fetch-site': 'cross-site',
      }),
    );
    expect(res.status).toBe(403);
    expect(
      publicOrigin(
        standalone({ host: 'localhost:3000', 'x-forwarded-host': 'evil.test' }),
        {} as never,
      ),
    ).toBe('http://localhost:3000');
  });

  it('behind a TLS-terminating proxy: fails closed without APP_ORIGIN, exact with it', () => {
    // The proxy terminates TLS, so the server sees http and the internal host; the browser sends https.
    const behind = () =>
      new Request('http://web.internal:3000/api/auth/logout', {
        method: 'POST',
        headers: {
          host: 'web.internal:3000',
          origin: 'https://app.example.com',
          'sec-fetch-site': 'same-origin',
        },
      });
    expect(handleLogout(behind()).status).toBe(403); // no APP_ORIGIN: refused, never trusted
    vi.stubEnv('APP_ORIGIN', 'https://app.example.com');
    try {
      expect(handleLogout(behind()).status).toBe(204);
      const wrong = new Request('http://web.internal:3000/api/auth/logout', {
        method: 'POST',
        headers: { origin: 'https://evil.example.com', 'sec-fetch-site': 'cross-site' },
      });
      expect(handleLogout(wrong).status).toBe(403);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('a rebinding page that points its own name at the server has its own origin, so the session cookie is not sent', () => {
    // evil.test resolves to the server: Host and Origin both say evil.test, so the guard cannot tell
    // it apart. The defence is the cookie: `__Host-ifx_session` is scoped to the real host, so the
    // browser never attaches it to evil.test and the write is unauthenticated (401).
    const res = handleLogout(
      standalone({
        host: 'evil.test:3000',
        origin: 'http://evil.test:3000',
        'sec-fetch-site': 'same-origin',
      }),
    );
    expect(res.status).toBe(204); // logging out an unauthenticated request is harmless
  });
});
