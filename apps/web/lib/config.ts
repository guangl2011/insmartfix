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
  if (
    raw === 'mock' &&
    env.NODE_ENV === 'production' &&
    env.INSMARTFIX_ALLOW_MOCK_IN_PRODUCTION !== '1'
  )
    throw new Error('DATA_SOURCE=mock is not allowed when NODE_ENV=production');
  const apiBaseUrl = (env.API_BASE_URL ?? 'http://localhost:8000').replace(/\/+$/, '');
  return { dataSource: raw, apiBaseUrl };
}
