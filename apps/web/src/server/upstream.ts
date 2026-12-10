/**
 * The API the BFF talks to (server-side only). `DATA_SOURCE=live` calls FastAPI at
 * `API_BASE_URL`; `DATA_SOURCE=mock` runs the contract mock (MSW, `@insmartfix/contracts/mocks`)
 * in this process, so the whole loop works with no backend (spec §4.2, TEST_PLAN §3).
 */
import { getServerConfig } from '@/lib/config';

type MockServer = { listen: (o: { onUnhandledRequest: 'bypass' }) => void };
const globalState = globalThis as typeof globalThis & { __ifxMock?: Promise<MockServer> };

/** Start the in-process mock API once per server process (survives dev hot reloads). */
function ensureMock(): Promise<MockServer> {
  globalState.__ifxMock ??= (async () => {
    const [{ setupServer }, { createMockApi }] = await Promise.all([
      import('msw/node'),
      import('@insmartfix/contracts/mocks'),
    ]);
    const { handlers } = createMockApi();
    const server = setupServer(...handlers);
    server.listen({ onUnhandledRequest: 'bypass' });
    return server;
  })();
  return globalState.__ifxMock;
}

export interface Upstream {
  /** Origin the `/v1/...` paths are appended to. */
  baseUrl: string;
  fetch: typeof fetch;
}

export async function getUpstream(
  env: Partial<NodeJS.ProcessEnv> = process.env,
): Promise<Upstream> {
  const { dataSource, apiBaseUrl } = getServerConfig(env);
  if (dataSource === 'mock') await ensureMock();
  return { baseUrl: apiBaseUrl, fetch: (...args) => fetch(...args) };
}
