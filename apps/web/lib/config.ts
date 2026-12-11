/**
 * Server-side runtime config — env vars only (TEST_PLAN §3).
 * DATA_SOURCE=mock → the UI talks to the MSW contract mock (M4); live → FastAPI at API_BASE_URL.
 */
export type DataSource = 'mock' | 'live';

export interface ServerConfig {
  dataSource: DataSource;
  apiBaseUrl: string;
}

/** Opt-out for local stacks only: derive the public origin from the request Host. Never in a deploy. */
export const HOST_ORIGIN_HATCH = 'INSMARTFIX_ALLOW_HOST_ORIGIN';

/**
 * Parses `APP_ORIGIN`: an origin only (scheme and host, optional port), no path, query, fragment
 * or credentials. Production requires https; elsewhere http is accepted for local runs.
 * Returns the normalized (lowercase) origin, or throws.
 */
export function parseAppOrigin(raw: string, production: boolean): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('APP_ORIGIN must be an origin such as https://app.example.com');
  }
  const bare = url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
  const hasPathLikeSuffix = /^[a-z]+:\/\/[^/?#]+[/?#]./i.test(raw.trim());
  if (!bare || hasPathLikeSuffix)
    throw new Error('APP_ORIGIN must be an origin only: no path, query, fragment or credentials');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && !production))
    throw new Error('APP_ORIGIN must be an https origin');
  return url.origin;
}

export function getServerConfig(env: Partial<NodeJS.ProcessEnv> = process.env): ServerConfig {
  const raw = (env.DATA_SOURCE ?? 'live').trim().toLowerCase();
  if (raw !== 'mock' && raw !== 'live') {
    throw new Error(`DATA_SOURCE must be "mock" or "live", got "${raw}"`);
  }
  // Fail closed: the contract mock accepts any password, so a production process must never
  // serve it. The e2e harness runs `next start` (NODE_ENV=production) against the mock and sets
  // the override; nothing else should.
  if (raw === 'mock' && env.NODE_ENV === 'production') {
    if (env.INSMARTFIX_ALLOW_MOCK_IN_PRODUCTION !== '1')
      throw new Error('DATA_SOURCE=mock is not allowed when NODE_ENV=production');
    // The e2e hatch runs on http://localhost; a deployment has an https public origin.
    if (env.APP_ORIGIN?.trim().toLowerCase().startsWith('https://'))
      throw new Error('INSMARTFIX_ALLOW_MOCK_IN_PRODUCTION is refused when APP_ORIGIN is https');
  }
  const production = env.NODE_ENV === 'production';
  const appOrigin = env.APP_ORIGIN?.trim();
  if (appOrigin) parseAppOrigin(appOrigin, production);
  // Fail closed: without a configured public origin the BFF trusts the request's Host header for
  // its CSRF check, which is fine on a local stack and wrong behind a load balancer. A live
  // production server must say its origin, or opt out explicitly (local stacks only).
  if (production && raw === 'live' && !appOrigin && env[HOST_ORIGIN_HATCH] !== '1')
    throw new Error(
      `APP_ORIGIN must be set (https origin) when NODE_ENV=production; local stacks may set ${HOST_ORIGIN_HATCH}=1`,
    );
  const apiBaseUrl = (env.API_BASE_URL ?? 'http://localhost:8000').replace(/\/+$/, '');
  return { dataSource: raw, apiBaseUrl };
}

/** Misconfigurations that are legal but unsafe; logged once at startup. */
export function configWarnings(env: Partial<NodeJS.ProcessEnv> = process.env): string[] {
  const out: string[] = [];
  const isProd = env.NODE_ENV === 'production';
  if (env.INSMARTFIX_ALLOW_MOCK_IN_PRODUCTION === '1')
    out.push(
      'INSMARTFIX_ALLOW_MOCK_IN_PRODUCTION is active: serving the contract mock (e2e only).',
    );
  if (env[HOST_ORIGIN_HATCH] === '1')
    out.push(
      env.APP_ORIGIN?.trim()
        ? `${HOST_ORIGIN_HATCH} is set but APP_ORIGIN wins; remove ${HOST_ORIGIN_HATCH}.`
        : `${HOST_ORIGIN_HATCH} is active: the CSRF check trusts the request Host header (local stacks only).`,
    );
  const hops = Number(env.TRUSTED_PROXY_HOPS ?? 0);
  if (isProd && env.DATA_SOURCE?.trim().toLowerCase() !== 'mock' && !(hops >= 1))
    out.push(
      'TRUSTED_PROXY_HOPS is unset: logins reach the API without a client address, so every ' +
        'user shares one login rate-limit bucket. Set it to the number of proxies in front of ' +
        'this server (fine on a local stack).',
    );
  return out;
}
