/**
 * Pure policy for the same-origin BFF proxy (T-AUTH-7, T-AUTH-17; D10 M-4).
 *
 * The browser never names an upstream path. It names one of the client routes below; the BFF
 * builds the upstream URL from the matching template. Contractor routes use the `/v1/me/*`
 * aliases, so the API resolves the contractor from the token and a client-sent id has nowhere
 * to go (FR-1.4).
 */

export type Method = 'GET' | 'POST';

interface Route {
  method: Method;
  /** Client path after `/api/v1/`, `:wo` is a UUID segment. */
  pattern: string;
  /** Upstream path (with `/v1`), `:wo` filled from the match. */
  upstream: string;
  /** Upstream timeout; uploads get longer than the default. */
  timeoutMs?: number;
  /** Query parameters that may be forwarded. */
  query?: readonly string[];
}

export const DEFAULT_TIMEOUT_MS = 15_000;
/** A 10 MB photo on a weak field connection (FR-7.7) needs longer than a JSON call. */
export const UPLOAD_TIMEOUT_MS = 60_000;

export const ROUTES: readonly Route[] = [
  { method: 'GET', pattern: 'me', upstream: '/v1/me' },
  { method: 'GET', pattern: 'me/schedule', upstream: '/v1/me/schedule' },
  { method: 'POST', pattern: 'me/accept/:wo', upstream: '/v1/me/accept/:wo' },
  { method: 'POST', pattern: 'me/decline/:wo', upstream: '/v1/me/decline/:wo' },
  { method: 'GET', pattern: 'workorders/:wo', upstream: '/v1/workorders/:wo' },
  {
    method: 'POST',
    pattern: 'workorders/:wo/transition',
    upstream: '/v1/workorders/:wo/transition',
  },
  {
    method: 'POST',
    pattern: 'workorders/:wo/photos',
    upstream: '/v1/workorders/:wo/photos',
    timeoutMs: UPLOAD_TIMEOUT_MS,
  },
  { method: 'POST', pattern: 'workorders/:wo/complete', upstream: '/v1/workorders/:wo/complete' },
  { method: 'GET', pattern: 'failure-codes', upstream: '/v1/failure-codes', query: ['subtype'] },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUBTYPE = /^[A-Za-z0-9_.-]{1,64}$/;

export type Resolution =
  | { ok: true; method: Method; upstreamPath: string; search: string; timeoutMs: number }
  | {
      ok: false;
      status: 400 | 404 | 405;
      code: 'VALIDATION_ERROR' | 'NOT_FOUND' | 'METHOD_NOT_ALLOWED';
    };

const bad = (): Resolution => ({ ok: false, status: 400, code: 'VALIDATION_ERROR' });
const notFound = (): Resolution => ({ ok: false, status: 404, code: 'NOT_FOUND' });

/**
 * Resolve a request to an upstream path, or refuse it. `rawPath` is the URL's raw pathname
 * (not decoded), so encoded dots and slashes are seen as what they are and refused outright.
 */
export function resolveProxyRequest(method: string, rawPath: string, search: string): Resolution {
  const prefix = '/api/v1/';
  if (!rawPath.startsWith(prefix)) return notFound();
  const rest = rawPath.slice(prefix.length);
  // No percent-encoding, backslashes, semicolons, control or non-ASCII characters anywhere.
  // eslint-disable-next-line no-control-regex
  if (rest === '' || /[%\\;\u0000-\u001f\u007f-￿]/.test(rest)) return bad();
  const segments = rest.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return bad();
  if (segments.some((s) => s.startsWith('__'))) return notFound(); // /__test/* and friends

  for (const route of ROUTES) {
    const want = route.pattern.split('/');
    if (want.length !== segments.length) continue;
    let wo = '';
    let match = true;
    for (let i = 0; i < want.length; i++) {
      if (want[i] === ':wo') {
        if (!UUID.test(segments[i]!)) {
          match = false;
          break;
        }
        wo = segments[i]!;
      } else if (want[i] !== segments[i]) {
        match = false;
        break;
      }
    }
    if (!match) continue;
    if (route.method !== method) return { ok: false, status: 405, code: 'METHOD_NOT_ALLOWED' };
    return {
      ok: true,
      method: route.method,
      upstreamPath: route.upstream.replace(':wo', wo),
      search: filterQuery(search, route.query ?? []),
      timeoutMs: route.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    };
  }
  return notFound();
}

function filterQuery(search: string, allowed: readonly string[]): string {
  if (allowed.length === 0) return '';
  const src = new URLSearchParams(search);
  const out = new URLSearchParams();
  for (const key of allowed) {
    const v = src.get(key);
    if (v !== null && SUBTYPE.test(v)) out.set(key, v);
  }
  const s = out.toString();
  return s ? `?${s}` : '';
}

/** Headers the browser may influence upstream. Everything else is dropped (cookie, host, forwarded-*). */
export const FORWARD_REQUEST_HEADERS = ['accept', 'content-type', 'idempotency-key'] as const;
/** Headers passed back to the browser. */
export const FORWARD_RESPONSE_HEADERS = ['content-type', 'retry-after'] as const;

export function forwardHeaders(incoming: Headers, token: string): Headers {
  const out = new Headers();
  for (const name of FORWARD_REQUEST_HEADERS) {
    const v = incoming.get(name);
    if (v !== null) out.set(name, v);
  }
  out.set('authorization', `Bearer ${token}`);
  return out;
}

export function isMutation(method: string): boolean {
  return method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
}

/**
 * CSRF guard for mutations (T-AUTH-17). SameSite=Lax already blocks cross-site POSTs; this
 * checks again with `Sec-Fetch-Site` and `Origin`. A mutation with neither header is refused:
 * browsers always send one of them, and nothing else should be calling these routes.
 */
export function isSameOriginMutation(headers: Headers, requestOrigin: string): boolean {
  const site = headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return false;
  const origin = headers.get('origin');
  if (origin !== null) return origin === requestOrigin;
  return site === 'same-origin';
}

const IPV4 = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV6 = /^[0-9a-fA-F:]{2,45}$/;

/**
 * The real client address, for the API's login rate limiter (NFR-6, M1-T4 `client_ip`).
 *
 * `trustedHops` is how many proxies we run behind (platform LB, CDN); each appends the address it
 * saw to X-Forwarded-For, so the client is the entry `trustedHops` from the right. Anything a
 * client wrote itself sits further left and is never read. With 0 hops (default) nothing is
 * forwarded and the API sees the BFF's own address.
 */
export function clientIp(incoming: Headers, trustedHops: number): string | null {
  if (!Number.isInteger(trustedHops) || trustedHops < 1) return null;
  const hops = (incoming.get('x-forwarded-for') ?? '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
  const ip = hops[hops.length - trustedHops];
  return ip !== undefined && (IPV4.test(ip) || (ip.includes(':') && IPV6.test(ip))) ? ip : null;
}
