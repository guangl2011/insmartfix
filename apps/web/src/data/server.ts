/**
 * Server-component data access. Server components resolve `GET /me` and page data here, straight
 * to the API (or the in-process mock) with the token from the httpOnly cookie; browser code only
 * ever calls same-origin `/api/*` (spec §4.2, FR-1.2).
 */
import {
  createApiClient,
  type MeResponse,
  type ScheduleResponse,
  type WorkOrderDetail,
} from '@insmartfix/contracts';
import { readSessionToken } from '../server/session';
import { getUpstream, type Upstream } from '../server/upstream';

export type MeResult =
  | { kind: 'ok'; me: MeResponse }
  | { kind: 'unauthenticated' }
  | { kind: 'error' };

export interface DataDeps {
  upstream?: () => Promise<Upstream>;
}

/** The session token from a `Cookie` header, as the server component sees it. */
export const tokenFromCookies = readSessionToken;

export async function fetchMe(token: string | null, deps: DataDeps = {}): Promise<MeResult> {
  if (!token) return { kind: 'unauthenticated' };
  try {
    const upstream = await (deps.upstream ?? getUpstream)();
    const client = createApiClient({
      baseUrl: upstream.baseUrl,
      getToken: () => token,
      fetch: (request) => upstream.fetch(request),
    });
    const { data, response } = await client.GET('/v1/me', {
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401) return { kind: 'unauthenticated' };
    return data ? { kind: 'ok', me: data } : { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
}

export type ScheduleResult =
  | { kind: 'ok'; schedule: ScheduleResponse }
  | { kind: 'unauthenticated' }
  | { kind: 'error' };

/** `GET /me/schedule`: offers and active jobs for the signed-in contractor (FR-2.1). */
export async function fetchSchedule(
  token: string | null,
  deps: DataDeps = {},
): Promise<ScheduleResult> {
  if (!token) return { kind: 'unauthenticated' };
  try {
    const upstream = await (deps.upstream ?? getUpstream)();
    const client = createApiClient({
      baseUrl: upstream.baseUrl,
      getToken: () => token,
      fetch: (request) => upstream.fetch(request),
    });
    const { data, response } = await client.GET('/v1/me/schedule', {
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401) return { kind: 'unauthenticated' };
    return data ? { kind: 'ok', schedule: data } : { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
}

export type WorkOrderResult =
  | { kind: 'ok'; detail: WorkOrderDetail }
  | { kind: 'unauthenticated' }
  /** 403 / 404: not (or no longer) this contractor's work order. */
  | { kind: 'gone' }
  | { kind: 'error' };

/** `GET /workorders/{wo}`: the detail with its decision and packet (FR-3.1 to FR-3.6). */
export async function fetchWorkOrder(
  token: string | null,
  woId: string,
  deps: DataDeps = {},
): Promise<WorkOrderResult> {
  if (!token) return { kind: 'unauthenticated' };
  try {
    const upstream = await (deps.upstream ?? getUpstream)();
    const client = createApiClient({
      baseUrl: upstream.baseUrl,
      getToken: () => token,
      fetch: (request) => upstream.fetch(request),
    });
    const { data, response } = await client.GET('/v1/workorders/{wo}', {
      params: { path: { wo: woId } },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403 || response.status === 404) return { kind: 'gone' };
    return data ? { kind: 'ok', detail: data as WorkOrderDetail } : { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
}
