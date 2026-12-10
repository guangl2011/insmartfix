import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createServerClock, OFFER_UNAVAILABLE_TOAST, type ClockPort } from '@insmartfix/core';
import type { WorkOrderDetail } from '@insmartfix/contracts';
import { axeViolations } from '../../test/axe';
import { createLocalStorage } from '../adapters';
import { IdentityProvider, ShellProvider, type ShellPorts } from '../shell';
import { detailCachePrefix, MAX_CACHED_JOBS, readCachedDetail, writeCachedDetail } from './cache';
import { JobFallback } from './JobFallback';
import { DETAIL_COPY, JobView } from './JobView';
import { primaryAction } from './primaryAction';

const push = vi.fn();
const replace = vi.fn();
const refresh = vi.fn();
const router = { push, replace, refresh };
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/jobs/x' }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));

const NOW = Date.parse('2026-12-10T12:00:00Z');
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const WO = '00000000-0000-4000-8000-000000000500';
const ME = { user_id: 'u1', name: 'Marco', role: 'contractor', tenant_id: 't' } as never;

const full = (over: Partial<WorkOrderDetail> = {}): WorkOrderDetail =>
  ({
    server_time: iso(NOW),
    wo_id: WO,
    asset: { id: 'a1', name: 'RTU-04', subtype: 'RTU' },
    site: { name: 'Midtown Tower', location: 'Roof' },
    symptom: 'Discharge air too warm',
    wo_source: 'SMART_DISPATCH',
    dispatch_state: 'PENDING',
    lifecycle_stage: null,
    sla_deadline: iso(NOW + 4 * MIN),
    match_score: 0.82,
    match_reason: 'Closest with HVAC cert',
    teaser: { likely_cause: 'contactor' },
    health_score: 44,
    failure_risk: 'HIGH',
    last_advanced_at: null,
    decision: {
      health_score: 44,
      failure_risk: 'HIGH',
      root_cause: 'Compressor contactor failing',
      recommended_action: 'Replace contactor',
      evidence_summary: 'Based on 3 recent events + 2 active insights',
      evidence: [{ kind: 'event', summary: 'Short-cycling', at: iso(NOW - 86_400_000) }],
    },
    pre_diagnostic_available: true,
    packet: {
      asset_identity: { name: 'RTU-04', subtype: 'RTU', location: 'Roof' },
      recent_events: [{ at: iso(NOW), kind: 'alarm', summary: 'High discharge temp' }],
      recent_maintenance: [],
      active_insights: [],
      predicted_parts: [],
    },
    lifecycle_history: [],
    predicted_failure_code: null,
    ...over,
  }) as unknown as WorkOrderDetail;

const noHistory = () =>
  full({ pre_diagnostic_available: false, packet: null, decision: null, health_score: null });

function ports(online = true) {
  let isOnline = online;
  const listeners = new Set<(o: boolean) => void>();
  const device: ClockPort = {
    now: () => NOW,
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
  };
  const value: ShellPorts = {
    connectivity: {
      isOnline: () => isOnline,
      subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
    },
    visibility: { isVisible: () => true, subscribe: () => () => {} },
    clock: createServerClock(device),
  };
  return {
    value,
    setOnline(next: boolean) {
      isOnline = next;
      act(() => listeners.forEach((l) => l(next)));
    },
  };
}

interface Calls {
  accept: Request[];
  decline: { body: unknown; req: Request }[];
}
function setup(
  detail: WorkOrderDetail,
  opts: {
    online?: boolean;
    stale?: false | 'error' | 'offline';
    onBack?: () => void;
    accept?: () => Response | Promise<Response>;
    decline?: () => Response | Promise<Response>;
  } = {},
) {
  const calls: Calls = { accept: [], decline: [] };
  const fetchImpl = async (req: Request) => {
    const path = new URL(req.url).pathname;
    if (path.includes('/accept/')) {
      calls.accept.push(req.clone());
      return (
        (await opts.accept?.()) ??
        Response.json(full({ dispatch_state: 'ACCEPTED', server_time: iso(NOW + 1000) }))
      );
    }
    if (path.includes('/decline/')) {
      calls.decline.push({ body: await req.clone().json(), req: req.clone() });
      return opts.decline?.() ?? new Response(null, { status: 204 });
    }
    return new Response(null, { status: 404 });
  };
  const p = ports(opts.online ?? true);
  const view = render(
    <ShellProvider ports={p.value}>
      <IdentityProvider me={ME}>
        <JobView
          detail={detail}
          stale={opts.stale}
          onBack={opts.onBack}
          api={{ origin: 'http://app.test', fetchImpl }}
        />
      </IdentityProvider>
    </ShellProvider>,
  );
  return { p, calls, view, user: userEvent.setup() };
}

beforeEach(() => {
  for (const m of [push, replace, refresh]) m.mockClear();
  localStorage.clear();
});

describe('primaryAction table (FR-3.7)', () => {
  it.each([
    ['PENDING', null, 'Accept'],
    ['ACCEPTED', null, 'Mark en route'],
    ['IN_PROGRESS', 'EN_ROUTE', 'Mark arrived'],
    ['IN_PROGRESS', 'ARRIVED', 'Start completion'],
    ['ACCEPTED', 'EN_ROUTE', 'Mark arrived'],
  ])('%s / %s -> %s', (dispatch_state, lifecycle_stage, label) => {
    expect(primaryAction({ dispatch_state, lifecycle_stage } as never)?.label).toBe(label);
  });
  it.each(['COMPLETED', 'ESCALATED', 'UNDISPATCHED', 'NO_CONTRACTORS'])('%s has none', (s) => {
    expect(primaryAction({ dispatch_state: s, lifecycle_stage: null } as never)).toBeNull();
  });
});

describe('T-WO-1, T-WO-2: the detail renders (FR-3.1 to FR-3.3)', () => {
  it('header, decision summary and packet sections', () => {
    setup(full());
    const header = screen.getByTestId('detail-header');
    expect(header).toHaveTextContent('RTU-04');
    expect(header).toHaveTextContent('Midtown Tower, Roof');
    expect(header).toHaveTextContent('Discharge air too warm');
    expect(header).toHaveTextContent('82% match · Closest with HVAC cert');
    expect(screen.getByTestId('detail-state')).toHaveTextContent('Pending');
    expect(screen.getByTestId('detail-state')).toHaveAttribute('data-tone', 'neutral');
    expect(screen.getByTestId('detail-sla')).toHaveTextContent('4m left');
    expect(screen.getByTestId('decision-summary')).toHaveTextContent('Health 44');
    expect(screen.getByTestId('packet-events')).toHaveTextContent('High discharge temp');
    expect(screen.queryByTestId('packet-no-history')).not.toBeInTheDocument();
  });

  it('the countdown shows only while the job is an offer; the stage chip is neutral', () => {
    setup(full({ dispatch_state: 'IN_PROGRESS', lifecycle_stage: 'EN_ROUTE' } as never));
    expect(screen.queryByTestId('detail-sla')).not.toBeInTheDocument();
    expect(screen.getByTestId('detail-state')).toHaveTextContent('En route');
    expect(screen.getByTestId('detail-state')).toHaveAttribute('data-tone', 'neutral');
  });

  it('is axe clean and the title bar has a >= 44 px back link', async () => {
    const { view } = setup(full());
    expect(screen.getByRole('link', { name: 'Back to inbox' })).toHaveAttribute('href', '/inbox');
    expect(screen.getByRole('link', { name: 'Back to inbox' }).className).toMatch(/min-h-tap/);
    expect(await axeViolations(view.container)).toEqual([]);
  });
});

describe('T-WO-3: no-packet fallback (FR-3.4)', () => {
  it('shows the honest panel, no cause, no empty boxes', () => {
    setup(noHistory());
    expect(screen.getByTestId('packet-no-history')).toHaveTextContent(
      'No history on this asset yet.',
    );
    expect(screen.queryByTestId('decision-summary')).not.toBeInTheDocument();
    expect(screen.queryByTestId('decision-cause')).not.toBeInTheDocument();
    for (const id of ['identity', 'events', 'maintenance', 'insights', 'parts'])
      expect(screen.queryByTestId(`packet-${id}`)).not.toBeInTheDocument();
    expect(screen.getByTestId('detail-header')).toHaveTextContent('Discharge air too warm');
  });
});

describe('T-WO-5: one primary per state (FR-3.7)', () => {
  it.each([
    [{}, 'Accept'],
    [{ dispatch_state: 'ACCEPTED' }, 'Mark en route'],
    [{ dispatch_state: 'IN_PROGRESS', lifecycle_stage: 'EN_ROUTE' }, 'Mark arrived'],
    [{ dispatch_state: 'IN_PROGRESS', lifecycle_stage: 'ARRIVED' }, 'Start completion'],
  ])('%j -> %s', (over, label) => {
    const { view } = setup(full(over as never));
    expect(screen.getByTestId('action-primary')).toHaveTextContent(label);
    expect(view.container.querySelectorAll('[data-variant="primary"]')).toHaveLength(1);
    expect(screen.getByTestId('action-bar')).toHaveClass('sticky', 'bottom-0');
  });

  it('a completed job has no action bar; Decline only while it is an offer', () => {
    setup(full({ dispatch_state: 'COMPLETED' } as never));
    expect(screen.queryByTestId('action-bar')).not.toBeInTheDocument();
  });

  it('Start completion is live (M4-T9)', () => {
    setup(full({ dispatch_state: 'IN_PROGRESS', lifecycle_stage: 'ARRIVED' } as never));
    expect(screen.getByTestId('action-primary')).toBeEnabled();
    expect(screen.queryByTestId('detail-decline')).not.toBeInTheDocument();
  });

  it('Mark en route is live (M4-T8)', () => {
    setup(full({ dispatch_state: 'ACCEPTED' } as never));
    expect(screen.getByTestId('action-primary')).toBeEnabled();
    expect(screen.queryByTestId('detail-decline')).not.toBeInTheDocument();
  });
});

describe('T-ACC-1: Accept returns the full packet (FR-4.1)', () => {
  it('shows Accepting…, then the accepted job from the response with no second fetch', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const { user, calls } = setup(noHistory(), {
      accept: async () => {
        await held;
        return Response.json(full({ dispatch_state: 'ACCEPTED', server_time: iso(NOW + 1000) }));
      },
    });
    await user.click(screen.getByTestId('action-primary'));
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Accepting…');
    expect(screen.getByTestId('detail-decline')).toBeDisabled();
    release();
    await waitFor(() => expect(screen.getByTestId('decision-summary')).toBeInTheDocument());
    expect(screen.getByTestId('packet-events')).toBeInTheDocument(); // the packet arrived with accept
    expect(screen.getByTestId('detail-state')).toHaveTextContent('Accepted');
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Mark en route');
    expect(calls.accept).toHaveLength(1); // and nothing else was fetched
    expect(new URL(calls.accept[0]!.url).pathname).toBe(`/api/v1/me/accept/${WO}`);
    expect(calls.accept[0]!.headers.get('idempotency-key')).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a 409 shows the stale-offer toast and refreshes from the server', async () => {
    const { user } = setup(full(), {
      accept: () =>
        Response.json(
          { error: { code: 'OFFER_UNAVAILABLE', message: 'x', reason: 'reassigned' } },
          { status: 409 },
        ),
    });
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByText(OFFER_UNAVAILABLE_TOAST)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it('a server error toasts and keeps the offer; a 401 goes to /login', async () => {
    const a = setup(full(), { accept: () => new Response(null, { status: 500 }) });
    await a.user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByText(DETAIL_COPY.actionFailed)).toBeInTheDocument();
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Accept');
    a.view.unmount();
    const b = setup(full(), { accept: () => new Response(null, { status: 401 }) });
    await b.user.click(screen.getByTestId('action-primary'));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
  });
});

describe('Decline from the detail (FR-4.2)', () => {
  it('Skip declines and returns to the inbox', async () => {
    const { user, calls } = setup(full());
    await user.click(screen.getByTestId('detail-decline'));
    await user.click(await screen.findByTestId('decline-skip'));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/inbox'));
    expect(calls.decline[0]!.body).toEqual({});
  });

  it('a double tap sends one decline while the first is in flight', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const { user, calls } = setup(full(), {
      decline: async () => {
        await held;
        return new Response(null, { status: 204 });
      },
    });
    await user.click(screen.getByTestId('detail-decline'));
    await user.dblClick(await screen.findByTestId('decline-skip'));
    expect(calls.decline).toHaveLength(1);
    release();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/inbox'));
  });

  it('a 409 closes the sheet with the toast; a failure keeps the sheet', async () => {
    const a = setup(full(), {
      decline: () =>
        Response.json({ error: { code: 'OFFER_UNAVAILABLE', message: 'x' } }, { status: 409 }),
    });
    await a.user.click(screen.getByTestId('detail-decline'));
    await a.user.click(await screen.findByTestId('decline-skip'));
    expect(await screen.findByText(OFFER_UNAVAILABLE_TOAST)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    a.view.unmount();
    const b = setup(full(), { decline: () => new Response(null, { status: 500 }) });
    await b.user.click(screen.getByTestId('detail-decline'));
    await b.user.click(await screen.findByTestId('decline-skip'));
    expect(await screen.findByText(DETAIL_COPY.actionFailed)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('T-WO-6: offline and stale states (FR-3.8)', () => {
  it('offline: the packet stays readable and the actions are read-only', () => {
    setup(full(), { online: false });
    expect(screen.getByTestId('decision-summary')).toBeInTheDocument();
    expect(screen.getByTestId('action-primary')).toBeDisabled();
    expect(screen.getByTestId('detail-decline')).toBeDisabled();
  });

  it('keeps the last good packet on the device, keyed by user; a stale copy is not re-cached', async () => {
    setup(full());
    const storage = createLocalStorage();
    await waitFor(async () => expect(await readCachedDetail(storage, 'u1', WO)).not.toBeNull());
    expect(await readCachedDetail(storage, 'someone-else', WO)).toBeNull();
    expect(detailCachePrefix('u1')).toBe('ifx:wo:u1:');
  });

  it('a stale copy shows the error with Retry above the packet', async () => {
    const { user } = setup(full(), { stale: 'error' });
    expect(screen.getByTestId('detail-stale')).toHaveTextContent(DETAIL_COPY.refreshFailed);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refresh).toHaveBeenCalled();
    expect(screen.getByTestId('decision-summary')).toBeInTheDocument();
    expect(await readCachedDetail(createLocalStorage(), 'u1', WO)).toBeNull();
  });
});

describe('stale copies are read-only (ux gate P2)', () => {
  it('Accept and Decline are disabled on a stale copy, and the offline copy has no Retry', () => {
    const { view } = setup(full(), { stale: 'offline' });
    expect(screen.getByTestId('detail-stale')).toHaveTextContent(DETAIL_COPY.offlineCopy);
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.getByTestId('action-primary')).toBeDisabled();
    expect(screen.getByTestId('detail-decline')).toBeDisabled();
    view.unmount();
    setup(full(), { stale: 'error' });
    expect(screen.getByTestId('action-primary')).toBeDisabled();
    expect(screen.getByTestId('detail-decline')).toBeDisabled();
  });

  it('a fresh offer stays actionable', () => {
    setup(full());
    expect(screen.getByTestId('action-primary')).toBeEnabled();
  });
});

describe('disabled lifecycle primaries explain themselves (ux gate P2)', () => {
  it('Start completion is enabled, has no hint, and opens the completion form (T-COMP-1)', async () => {
    const { user } = setup(
      full({ dispatch_state: 'IN_PROGRESS', lifecycle_stage: 'ARRIVED' } as never),
    );
    expect(screen.getByTestId('action-primary')).toBeEnabled();
    expect(screen.queryByTestId('action-hint')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('action-primary'));
    expect(push).toHaveBeenCalledWith(`/jobs/${full().wo_id}/complete`);
  });

  it('Accept has no hint', () => {
    setup(full());
    expect(screen.queryByTestId('action-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('action-primary')).not.toHaveAttribute('aria-describedby');
  });
});

describe('back link on every non-happy path (ux gate P2)', () => {
  it('the title bar always has a way back, in the embedded read too', async () => {
    const onBack = vi.fn();
    setup(full(), { stale: 'offline', onBack });
    await userEvent.click(screen.getByTestId('detail-back'));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('detail cache hygiene (ux gate P3)', () => {
  it('keeps at most 20 jobs per user, evicting the oldest, and never the one just written', async () => {
    const storage = createLocalStorage();
    for (let i = 0; i < MAX_CACHED_JOBS + 3; i++)
      await writeCachedDetail(
        storage,
        'u1',
        full({ wo_id: `00000000-0000-4000-8000-0000000009${String(i).padStart(2, '0')}` } as never),
        1000 + i,
      );
    const keys = await storage.keys(detailCachePrefix('u1'));
    expect(keys).toHaveLength(MAX_CACHED_JOBS);
    const first = '00000000-0000-4000-8000-000000000900';
    const last = `00000000-0000-4000-8000-0000000009${MAX_CACHED_JOBS + 2}`;
    expect(await readCachedDetail(storage, 'u1', first)).toBeNull();
    expect(await readCachedDetail(storage, 'u1', last)).not.toBeNull();
    // another user's entries are untouched
    await writeCachedDetail(storage, 'u2', full(), 1);
    expect(await storage.keys(detailCachePrefix('u1'))).toHaveLength(MAX_CACHED_JOBS);
  });

  it('ignores cached JSON that is not a work-order detail', async () => {
    const storage = createLocalStorage();
    const key = `${detailCachePrefix('u1')}${WO}`;
    for (const bad of [
      'not json',
      '{}',
      '{"detail":{"wo_id":1}}',
      JSON.stringify({ detail: { wo_id: 'other' } }),
    ]) {
      await storage.set(key, bad);
      expect(await readCachedDetail(storage, 'u1', WO)).toBeNull();
    }
  });
});

describe('JobFallback (T-WO-6)', () => {
  const wrap = (node: React.ReactNode) =>
    render(
      <ShellProvider ports={ports().value}>
        <IdentityProvider me={ME}>{node}</IdentityProvider>
      </ShellProvider>,
    );

  it('shows the last packet with the refresh error when this device holds one', async () => {
    await writeCachedDetail(createLocalStorage(), 'u1', full());
    wrap(<JobFallback woId={WO} reason="error" />);
    expect(await screen.findByTestId('detail-stale')).toBeInTheDocument();
    expect(screen.getByTestId('decision-summary')).toBeInTheDocument();
  });

  it('shows "Couldn\'t load this job" with Retry when there is nothing cached', async () => {
    const onRetry = vi.fn();
    const { container } = wrap(<JobFallback woId={WO} reason="error" onRetry={onRetry} />);
    expect(screen.getByTestId('detail-back')).toHaveAttribute('href', '/inbox'); // never a dead end
    expect(await screen.findByTestId('detail-error')).toHaveTextContent("Couldn't load this job");
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('a job that is gone says so and never shows a cached copy', async () => {
    await writeCachedDetail(createLocalStorage(), 'u1', full());
    wrap(<JobFallback woId={WO} reason="gone" />);
    expect(screen.getByTestId('detail-gone')).toHaveTextContent('This job is no longer available.');
    expect(screen.getByRole('link', { name: 'Go to inbox' })).toHaveAttribute('href', '/inbox');
    expect(screen.getByTestId('detail-back')).toBeInTheDocument();
    expect(screen.queryByTestId('decision-summary')).not.toBeInTheDocument();
  });

  it('shows the skeleton while it looks for a cached copy', () => {
    wrap(<JobFallback woId={WO} reason="error" />);
    expect(screen.getByTestId('skeleton-list')).toBeInTheDocument();
  });
});
