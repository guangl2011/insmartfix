/**
 * Same-origin BFF handlers (FR-1.2, FR-1.4, NFR-6): login, logout and the allow-listed API proxy.
 * They read the httpOnly session cookie, inject the bearer token, and never return it. The JWT
 * therefore never reaches browser JS.
 */
import {
  forwardHeaders,
  FORWARD_RESPONSE_HEADERS,
  isMutation,
  clientIp,
  isSameOriginMutation,
  resolveProxyRequest,
} from './proxy-policy';
import {
  clearedCookie,
  readSessionToken,
  serializeCookie,
  sessionCookie,
  sessionMaxAge,
} from './session';
import { getUpstream, type Upstream } from './upstream';

/**
 * The origin browsers use, for the CSRF check on mutations.
 *
 * `APP_ORIGIN` wins when set (required behind a TLS-terminating proxy, where the server sees an
 * internal scheme and host). Otherwise it is the scheme of the request URL plus the `Host` header
 * the browser sent. `request.url` itself is not trusted for the host: the standalone image binds
 * `HOSTNAME=0.0.0.0`, so Next reports `http://0.0.0.0:3000` and every real same-origin request
 * would be refused. A cross-site page cannot change the `Host` its victim's browser sends, so the
 * check still compares the attacker's `Origin` against the real target.
 */
/** Matches no `Origin` header value (browsers send `scheme://host` or the string `null`). */
const INVALID_ORIGIN = 'invalid-app-origin';
const HOST_PATTERN = /^(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9.-]+)(?::\d{1,5})?$/;

export function publicOrigin(
  request: Request,
  env: Partial<NodeJS.ProcessEnv> = process.env,
): string {
  const configured = env.APP_ORIGIN?.trim();
  if (configured) {
    try {
      return new URL(configured).origin; // lowercased, no trailing slash
    } catch {
      // Startup validation rejects this, so it should be unreachable. Never fall back to the
      // Host header when an operator did configure an origin: return one no Origin can equal.
      return INVALID_ORIGIN;
    }
  }
  const url = new URL(request.url);
  const host = request.headers.get('host');
  // Browsers send Host lowercase, but a proxy may not; IPv6 literals keep their brackets.
  return host && HOST_PATTERN.test(host) ? `${url.protocol}//${host.toLowerCase()}` : url.origin;
}

export const MAX_BODY_BYTES = 11 * 1024 * 1024; // 10 MB photo + multipart overhead
const MAX_LOGIN_BODY_BYTES = 4 * 1024;
const UPSTREAM_TIMEOUT_MS = 15_000;

export interface ProxyDeps {
  upstream?: () => Promise<Upstream>;
  now?: () => number;
}

const NO_STORE = { 'cache-control': 'no-store' };

function envelope(status: number, code: string, message: string, headers: HeadersInit = {}) {
  return Response.json(
    { error: { code, message }, server_time: new Date().toISOString() },
    { status, headers: { ...NO_STORE, ...headers } },
  );
}

const unauthenticated = () =>
  envelope(401, 'UNAUTHENTICATED', 'Sign in again', {
    'set-cookie': serializeCookie(clearedCookie()),
  });
const forbiddenOrigin = () => envelope(403, 'FORBIDDEN', 'Cross-origin request refused');
const unavailable = () => envelope(502, 'INTERNAL', 'The server is unreachable');

function copyResponseHeaders(from: Headers): Headers {
  const out = new Headers(NO_STORE);
  for (const name of FORWARD_RESPONSE_HEADERS) {
    const v = from.get(name);
    if (v !== null) out.set(name, v);
  }
  return out;
}

/**
 * Read a request body up to `max` bytes. A bad or oversized Content-Length is refused up front,
 * and a chunked body is counted as it streams, so a huge upload is never fully buffered.
 */
export async function readLimited(
  request: Request,
  max: number,
): Promise<Uint8Array | 'too-large' | 'invalid'> {
  const header = request.headers.get('content-length');
  if (header !== null) {
    if (!/^\d+$/.test(header)) return 'invalid';
    if (Number(header) > max) return 'too-large';
  }
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return 'too-large';
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** `/api/v1/**`: allow-listed, token-injecting proxy to the API. */
export async function handleProxy(request: Request, deps: ProxyDeps = {}): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const resolved = resolveProxyRequest(method, url.pathname, url.search);
  if (!resolved.ok) return envelope(resolved.status, resolved.code, 'Not available');

  if (isMutation(method) && !isSameOriginMutation(request.headers, publicOrigin(request)))
    return forbiddenOrigin();

  const token = readSessionToken(request.headers.get('cookie'));
  if (!token) return unauthenticated();

  let body: Uint8Array | undefined;
  if (method === 'POST') {
    const read = await readLimited(request, MAX_BODY_BYTES);
    if (read === 'too-large') return envelope(413, 'PAYLOAD_TOO_LARGE', 'Too large');
    if (read === 'invalid') return envelope(400, 'VALIDATION_ERROR', 'Bad request');
    body = read;
  }

  try {
    const upstream = await (deps.upstream ?? getUpstream)();
    const res = await upstream.fetch(
      `${upstream.baseUrl}${resolved.upstreamPath}${resolved.search}`,
      {
        method,
        headers: forwardHeaders(request.headers, token),
        body: body as BodyInit | undefined,
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(resolved.timeoutMs),
      },
    );
    const headers = copyResponseHeaders(res.headers);
    // The API says this token is no good (expired, revoked): drop the cookie so the next
    // navigation goes to /login instead of looping.
    if (res.status === 401) headers.append('set-cookie', serializeCookie(clearedCookie()));
    return new Response(res.status === 204 ? null : res.body, { status: res.status, headers });
  } catch {
    return unavailable();
  }
}

/** Headers for the upstream login call: the client address (trusted hops only) for rate limiting. */
function loginHeaders(request: Request, env: Partial<NodeJS.ProcessEnv> = process.env): Headers {
  const headers = new Headers({ 'content-type': 'application/json', accept: 'application/json' });
  const ip = clientIp(request.headers, Number(env.TRUSTED_PROXY_HOPS ?? 0));
  // Set (never append to) X-Forwarded-For: the API trusts the BFF's own address as a proxy and
  // reads the client from this header, so a client-supplied chain must not pass through.
  if (ip) headers.set('x-forwarded-for', ip);
  return headers;
}

/** `POST /api/auth/login`: exchange credentials for the cookie; the token is never in the body. */
export async function handleLogin(request: Request, deps: ProxyDeps = {}): Promise<Response> {
  if (!isSameOriginMutation(request.headers, publicOrigin(request))) return forbiddenOrigin();

  let creds: { email?: unknown; password?: unknown };
  const raw = await readLimited(request, MAX_LOGIN_BODY_BYTES);
  if (raw === 'too-large') return envelope(413, 'PAYLOAD_TOO_LARGE', 'Too large');
  try {
    if (raw === 'invalid') throw new Error('bad length');
    creds = JSON.parse(new TextDecoder().decode(raw)) as typeof creds;
  } catch {
    return envelope(422, 'VALIDATION_ERROR', 'Email and password are required');
  }
  if (typeof creds.email !== 'string' || typeof creds.password !== 'string')
    return envelope(422, 'VALIDATION_ERROR', 'Email and password are required');

  try {
    const upstream = await (deps.upstream ?? getUpstream)();
    const res = await upstream.fetch(`${upstream.baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: loginHeaders(request),
      body: JSON.stringify({ email: creds.email, password: creds.password }),
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) {
      // 401 INVALID_CREDENTIALS and 429 RATE_LIMITED pass through unchanged (T-AUTH-2).
      return new Response(res.body, {
        status: res.status,
        headers: copyResponseHeaders(res.headers),
      });
    }
    const data = (await res.json()) as {
      access_token: string;
      expires_at?: string;
      user: unknown;
      server_time?: string;
    };
    if (
      typeof data.access_token !== 'string' ||
      !/^[\x21-\x7e]+$/.test(data.access_token) ||
      /[;,"\\]/.test(data.access_token)
    )
      return unavailable(); // contract drift: never mint a cookie from a malformed token
    const now = (deps.now ?? Date.now)();
    return Response.json(
      { user: data.user, expires_at: data.expires_at, server_time: data.server_time },
      {
        headers: {
          ...NO_STORE,
          'set-cookie': serializeCookie(
            sessionCookie(data.access_token, sessionMaxAge(data.expires_at, now)),
          ),
        },
      },
    );
  } catch {
    return unavailable();
  }
}

const LOGOUT_TIMEOUT_MS = 5_000;
/** `1` when the API confirmed the token is dead, `0` when it could not be reached (it then runs to its expiry). */
export const REVOKED_HEADER = 'x-ifx-revoked'; // keep in sync with src/account/notices.ts

/**
 * `POST /api/auth/logout` (FR-8.1, T-AUTH-13, D11): revoke the token upstream FIRST, while the
 * cookie still holds it, then clear the cookie. The revocation is best effort: if the API is
 * unreachable or refuses, the cookie is still cleared (a user must never be trapped signed in)
 * and the token simply runs to its own expiry (the response says so in `x-ifx-revoked: 0` and the
 * login page tells the user, mirroring the mobile 'notRevoked' notice). The browser can only drop an httpOnly cookie through
 * this response, so the client wipes local data only after it gets the 204.
 */
export async function handleLogout(request: Request, deps: ProxyDeps = {}): Promise<Response> {
  if (!isSameOriginMutation(request.headers, publicOrigin(request))) return forbiddenOrigin();
  const token = readSessionToken(request.headers.get('cookie'));
  // Nothing to revoke without a session; a 401 means the token was already dead, which is what
  // logout wanted.
  let revoked = !token;
  if (token) {
    try {
      const upstream = await (deps.upstream ?? getUpstream)();
      const res = await upstream.fetch(`${upstream.baseUrl}/v1/auth/logout`, {
        method: 'POST',
        headers: forwardHeaders(request.headers, token),
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(LOGOUT_TIMEOUT_MS),
      });
      revoked = res.ok || res.status === 401;
    } catch {
      /* best effort: see above */
    }
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...NO_STORE,
      // Lets the screen tell the user when the server could not end the session everywhere.
      [REVOKED_HEADER]: revoked ? '1' : '0',
      'set-cookie': serializeCookie(clearedCookie()),
    },
  });
}
