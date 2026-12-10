// @vitest-environment node
import {
  clientIp,
  DEFAULT_TIMEOUT_MS,
  forwardHeaders,
  isSameOriginMutation,
  resolveProxyRequest,
  UPLOAD_TIMEOUT_MS,
} from './proxy-policy';

const WO = '00000000-0000-4000-8000-000000000a01';
const resolve = (m: string, p: string, q = '') => resolveProxyRequest(m, p, q);

describe('proxy policy: route templates', () => {
  it('maps client routes to /v1/me/* and workorder upstream paths', () => {
    expect(resolve('GET', '/api/v1/me/schedule')).toMatchObject({
      ok: true,
      upstreamPath: '/v1/me/schedule',
    });
    expect(resolve('POST', `/api/v1/me/accept/${WO}`)).toMatchObject({
      ok: true,
      upstreamPath: `/v1/me/accept/${WO}`,
    });
    expect(resolve('POST', `/api/v1/workorders/${WO}/complete`)).toMatchObject({
      ok: true,
      upstreamPath: `/v1/workorders/${WO}/complete`,
    });
  });

  it('T-AUTH-7: a client-addressed contractor route does not exist', () => {
    const other = '00000000-0000-4000-8000-000000000c02';
    expect(resolve('GET', `/api/v1/contractor/${other}/schedule`)).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(resolve('POST', `/api/v1/contractor/${other}/accept/${WO}`)).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it('T-AUTH-7: client-sent ids in the query are dropped', () => {
    const r = resolve('GET', '/api/v1/me/schedule', '?contractor_id=other&cid=other');
    expect(r).toMatchObject({ ok: true, search: '' });
    const f = resolve('GET', '/api/v1/failure-codes', '?subtype=RTU&contractor_id=x');
    expect(f).toMatchObject({ ok: true, search: '?subtype=RTU' });
  });

  it('refuses a wrong method on a known route', () => {
    expect(resolve('POST', '/api/v1/me/schedule')).toMatchObject({ ok: false, status: 405 });
    expect(resolve('GET', `/api/v1/me/accept/${WO}`)).toMatchObject({ ok: false, status: 405 });
  });

  it('refuses a work-order segment that is not a UUID', () => {
    expect(resolve('GET', '/api/v1/workorders/1')).toMatchObject({ ok: false, status: 404 });
    expect(resolve('GET', `/api/v1/workorders/${WO}x`)).toMatchObject({ ok: false, status: 404 });
  });
});

describe('T-AUTH-17: path hardening', () => {
  const refused = [
    '/api/v1/../healthz',
    '/api/v1/me/../../admin',
    '/api/v1/./me',
    '/api/v1/me//schedule',
    '/api/v1/',
    '/api/v1/me/%2e%2e/schedule',
    '/api/v1/%2e%2e/x',
    '/api/v1/me%2fschedule',
    '/api/v1/me%5cschedule',
    '/api/v1/me\\schedule',
    '/api/v1/me;x/schedule',
    '/api/v1/https://evil.test/x',
    '/api/v1//evil.test/x',
    '/api/v1/me/schedulé',
  ];
  it.each(refused)('refuses %s', (path) => {
    expect(resolve('GET', path)).toMatchObject({ ok: false });
  });

  it('refuses /__test/* and other reserved prefixes', () => {
    expect(resolve('POST', '/api/v1/__test/clock')).toMatchObject({ ok: false, status: 404 });
    expect(resolve('GET', '/api/v1/me/__test')).toMatchObject({ ok: false, status: 404 });
  });

  it('refuses anything outside /api/v1/', () => {
    expect(resolve('GET', '/v1/me')).toMatchObject({ ok: false, status: 404 });
  });
});

describe('T-AUTH-17: header allow-list', () => {
  it('forwards only accept, content-type and idempotency-key, plus the injected bearer', () => {
    const incoming = new Headers({
      accept: 'application/json',
      'content-type': 'application/json',
      'idempotency-key': 'retry-0001',
      cookie: '__Host-ifx_session=secret',
      authorization: 'Bearer client-supplied',
      'x-forwarded-for': '6.6.6.6',
      host: 'evil.test',
      'x-contractor-id': 'other',
    });
    const out = forwardHeaders(incoming, 'tok');
    expect([...out.keys()].sort()).toEqual([
      'accept',
      'authorization',
      'content-type',
      'idempotency-key',
    ]);
    expect(out.get('authorization')).toBe('Bearer tok');
  });
});

describe('T-AUTH-17: Origin / Sec-Fetch-Site check', () => {
  const origin = 'https://app.test';
  it('accepts same-origin fetches', () => {
    expect(
      isSameOriginMutation(new Headers({ 'sec-fetch-site': 'same-origin', origin }), origin),
    ).toBe(true);
    expect(isSameOriginMutation(new Headers({ origin }), origin)).toBe(true);
    expect(isSameOriginMutation(new Headers({ 'sec-fetch-site': 'same-origin' }), origin)).toBe(
      true,
    );
  });
  it('refuses cross-site, same-site, a foreign Origin, and no signal at all', () => {
    expect(
      isSameOriginMutation(new Headers({ 'sec-fetch-site': 'cross-site', origin }), origin),
    ).toBe(false);
    expect(isSameOriginMutation(new Headers({ 'sec-fetch-site': 'same-site' }), origin)).toBe(
      false,
    );
    expect(isSameOriginMutation(new Headers({ origin: 'https://evil.test' }), origin)).toBe(false);
    expect(isSameOriginMutation(new Headers(), origin)).toBe(false);
  });
});

describe('T-AUTH-8: client address for the login rate limiter', () => {
  const h = (xff?: string) => new Headers(xff ? { 'x-forwarded-for': xff } : {});

  it('reads the entry added by the trusted proxy, counted from the right', () => {
    expect(clientIp(h('203.0.113.9'), 1)).toBe('203.0.113.9');
    expect(clientIp(h('198.51.100.7, 203.0.113.9'), 1)).toBe('203.0.113.9');
    expect(clientIp(h('198.51.100.7, 203.0.113.9, 10.0.0.5'), 2)).toBe('203.0.113.9');
  });

  it('ignores whatever the client wrote to the left of the trusted hops', () => {
    expect(clientIp(h('6.6.6.6, 1.2.3.4, 203.0.113.9'), 1)).toBe('203.0.113.9');
    expect(clientIp(h('6.6.6.6'), 2)).toBeNull();
  });

  it('forwards nothing with no trusted hops, a missing header or a non-IP value', () => {
    expect(clientIp(h('203.0.113.9'), 0)).toBeNull();
    expect(clientIp(h('203.0.113.9'), Number.NaN)).toBeNull();
    expect(clientIp(h(), 1)).toBeNull();
    expect(clientIp(h('not-an-ip'), 1)).toBeNull();
    expect(clientIp(h('999.1.1.1'), 1)).toBeNull();
  });

  it('accepts IPv6', () => {
    expect(clientIp(h('2001:db8::1'), 1)).toBe('2001:db8::1');
  });
});

describe('L4: upstream timeouts', () => {
  it('gives photo uploads a longer timeout than JSON calls', () => {
    expect(resolve('POST', `/api/v1/workorders/${WO}/photos`)).toMatchObject({
      timeoutMs: UPLOAD_TIMEOUT_MS,
    });
    expect(resolve('GET', '/api/v1/me')).toMatchObject({ timeoutMs: DEFAULT_TIMEOUT_MS });
    expect(UPLOAD_TIMEOUT_MS).toBeGreaterThan(DEFAULT_TIMEOUT_MS);
  });
});
