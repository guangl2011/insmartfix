/**
 * Server-side runtime config — env vars only (TEST_PLAN §3).
 * DATA_SOURCE=mock → the UI talks to the MSW contract mock (M4); live → FastAPI at API_BASE_URL.
 */
export type DataSource = 'mock' | 'live';

export interface ServerConfig {
  dataSource: DataSource;
  apiBaseUrl: string;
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
  const hops = Number(env.TRUSTED_PROXY_HOPS ?? 0);
  if (isProd && env.DATA_SOURCE?.trim().toLowerCase() !== 'mock' && !(hops >= 1))
    out.push(
      'TRUSTED_PROXY_HOPS is unset: logins reach the API without a client address, so every ' +
        'user shares one login rate-limit bucket. Set it to the number of proxies in front of ' +
        'this server (fine on a local stack).',
    );
  return out;
}
