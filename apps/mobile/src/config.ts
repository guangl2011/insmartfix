/**
 * Mobile runtime config. Expo inlines EXPO_PUBLIC_* at bundle time; EAS profiles set them per ring.
 * DATA_SOURCE=mock → the MSW contract mock in-process; live → FastAPI at API_BASE_URL via /me/* routes.
 */
export type DataSource = 'mock' | 'live';

export interface MobileConfig {
  dataSource: DataSource;
  apiBaseUrl: string;
  /** Crash reporting is on only when a DSN is configured (NFR-7, DSN optional). */
  sentryDsn: string | null;
  /** `MOCK_SCENARIOS` string for the contract mocks (mock data source only). */
  mockScenarios: string;
  /** Account → Support link (FR-8.1). */
  supportUrl: string;
  /**
   * Mock data source only (E2E builds): extra time added to every seeded offer whose SLA is still
   * running at sign-in, so a slow CI simulator doesn't expire the 45 s offer mid-flow. 0 = off.
   */
  mockSlaGraceMs: number;
}

/** Placeholder until the product confirms the support destination (set EXPO_PUBLIC_SUPPORT_URL). */
export const DEFAULT_SUPPORT_URL = 'https://insmart.ai/support';

/** Only an `https:` URL is accepted (never a `javascript:`/`intent:`/custom scheme); else the default. */
function httpsUrlOr(raw: string | undefined, fallback: string): string {
  try {
    const u = new URL(raw?.trim() ?? '');
    return u.protocol === 'https:' ? u.toString() : fallback;
  } catch {
    return fallback;
  }
}

// Expo only inlines `process.env.EXPO_PUBLIC_*` when accessed by full name, so read them explicitly.
const bundledEnv = {
  EXPO_PUBLIC_DATA_SOURCE: process.env.EXPO_PUBLIC_DATA_SOURCE,
  EXPO_PUBLIC_API_BASE_URL: process.env.EXPO_PUBLIC_API_BASE_URL,
  EXPO_PUBLIC_SENTRY_DSN: process.env.EXPO_PUBLIC_SENTRY_DSN,
  EXPO_PUBLIC_MOCK_SCENARIOS: process.env.EXPO_PUBLIC_MOCK_SCENARIOS,
  EXPO_PUBLIC_SUPPORT_URL: process.env.EXPO_PUBLIC_SUPPORT_URL,
  EXPO_PUBLIC_MOCK_SLA_GRACE_MS: process.env.EXPO_PUBLIC_MOCK_SLA_GRACE_MS,
};

export function getMobileConfig(
  env: Record<string, string | undefined> = bundledEnv,
): MobileConfig {
  const raw = (env.EXPO_PUBLIC_DATA_SOURCE ?? 'mock').trim().toLowerCase();
  const dataSource: DataSource = raw === 'live' ? 'live' : 'mock';
  const apiBaseUrl = (env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8000').replace(/\/+$/, '');
  const sentryDsn = env.EXPO_PUBLIC_SENTRY_DSN?.trim() || null;
  const mockScenarios = env.EXPO_PUBLIC_MOCK_SCENARIOS?.trim() ?? '';
  const supportUrl = httpsUrlOr(env.EXPO_PUBLIC_SUPPORT_URL, DEFAULT_SUPPORT_URL);
  const grace = Number(env.EXPO_PUBLIC_MOCK_SLA_GRACE_MS);
  // Never applies to the live data source: real SLA deadlines are the server's.
  const mockSlaGraceMs =
    dataSource === 'mock' && Number.isFinite(grace) && grace > 0 ? Math.floor(grace) : 0;
  return { dataSource, apiBaseUrl, sentryDsn, mockScenarios, supportUrl, mockSlaGraceMs };
}
