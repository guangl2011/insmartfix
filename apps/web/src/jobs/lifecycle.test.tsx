import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createServerClock, type ClockPort } from '@insmartfix/core';
import type { WorkOrderDetail } from '@insmartfix/contracts';
import { axeViolations } from '../../test/axe';
import { IdentityProvider, ShellProvider, type ShellPorts } from '../shell';
import { CONFIRM_COPY, DETAIL_COPY, JobView } from './JobView';

const refresh = vi.fn();
const replace = vi.fn();
const router = { push: vi.fn(), replace, refresh };
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/jobs/x' }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));

const NOW = Date.parse('2026-12-10T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const WO = '00000000-0000-4000-8000-000000000504';
const ME = { user_id: 'u1', name: 'Marco', role: 'contractor', tenant_id: 't' } as never;
const EVENT = '00000000-0000-4000-8000-0000000000e1';

const job = (over: Partial<WorkOrderDetail> = {}): WorkOrderDetail =>
  ({
    server_time: iso(NOW),
    wo_id: WO,
    asset: { id: 'a1', name: 'RTU-04', subtype: 'RTU' },
    site: { name: 'Midtown Tower', location: 'Roof' },
    symptom: 'Discharge air too warm',
    wo_source: 'SMART_DISPATCH',
    dispatch_state: 'ACCEPTED',
    lifecycle_stage: null,
    sla_deadline: null,
    match_score: 0.82,
    match_reason: 'x',
    teaser: { likely_cause: null },
    health_score: null,
    failure_risk: null,
    last_advanced_at: null,
    decision: null,
    pre_diagnostic_available: false,
    packet: null,
    lifecycle_history: [],
    predicted_failure_code: null,
    ...over,
  }) as unknown as WorkOrderDetail;

function setup(
  detail: WorkOrderDetail,
  opts: {
    online?: boolean;
    transition?: (body: {
      action: string;
      stage?: string;
      corrects_event_id?: string;
    }) => Response | Promise<Response>;
  } = {},
) {
  const calls: {
    body: { action: string; stage?: string; corrects_event_id?: string };
    key: string | null;
  }[] = [];
  let online = opts.online ?? true;
  const device: ClockPort = {
    now: () => NOW,
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
  };
  const ports: ShellPorts = {
    connectivity: { isOnline: () => online, subscribe: () => () => {} },
    visibility: { isVisible: () => true, subscribe: () => () => {} },
    clock: createServerClock(device),
  };
  const fetchImpl = async (req: Request) => {
    if (new URL(req.url).pathname.endsWith('/transition')) {
      const body = await req.clone().json();
      calls.push({ body, key: req.headers.get('idempotency-key') });
      return (await opts.transition?.(body)) ?? new Response(null, { status: 500 });
    }
    return new Response(null, { status: 404 });
  };
  const view = render(
    <ShellProvider ports={ports}>
      <IdentityProvider me={ME}>
        <JobView detail={detail} api={{ origin: 'http://app.test', fetchImpl }} />
      </IdentityProvider>
    </ShellProvider>,
  );
  return { calls, view, user: userEvent.setup(), setOnline: (o: boolean) => (online = o) };
}

const advanced = (stage: string | null, event = EVENT) =>
  Response.json({
    server_time: iso(NOW + 5000),
    lifecycle_stage: stage,
    event_id: event,
    history: [
      { event_id: event, type: 'ADVANCE', stage, actor_user_id: 'u1', at: iso(NOW + 5000) },
    ],
  });

beforeEach(() => {
  refresh.mockClear();
  replace.mockClear();
});

describe('T-LIFE-1: En route to Arrived with a confirm (FR-6.1, FR-6.2)', () => {
  it('asks "Mark en route? This is logged." before writing anything, and Cancel writes nothing', async () => {
    const { user, calls } = setup(job());
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Mark en route');
    await user.click(screen.getByTestId('action-primary'));
    expect(screen.getByTestId('action-hint')).toHaveTextContent('Mark en route? This is logged.');
    expect(CONFIRM_COPY.arrived).toBe('Mark arrived? This is logged.');
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Confirm');
    expect(calls).toHaveLength(0);
    await user.click(screen.getByTestId('step-cancel'));
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Mark en route');
    expect(calls).toHaveLength(0);
  });

  it('Confirm advances to EN_ROUTE with an Idempotency-Key, and the tracker and primary follow', async () => {
    const { user, calls } = setup(job(), { transition: () => advanced('EN_ROUTE') });
    await user.click(screen.getByTestId('action-primary'));
    await user.click(screen.getByTestId('action-primary'));
    await waitFor(() =>
      expect(screen.getByTestId('action-primary')).toHaveTextContent('Mark arrived'),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ action: 'advance', stage: 'EN_ROUTE' });
    expect(calls[0]!.key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(screen.getByTestId('detail-state')).toHaveTextContent('En route');
    const current = document.querySelector('[aria-current="step"]');
    expect(current).toHaveAttribute('data-step', 'EN_ROUTE');
    expect(screen.queryByTestId('action-hint')).not.toBeInTheDocument(); // no stale confirm text
    expect(screen.queryByTestId('step-cancel')).not.toBeInTheDocument();
  });

  it('EN_ROUTE then ARRIVED reaches Start completion, still one primary per state', async () => {
    const { user, calls, view } = setup(
      job({ dispatch_state: 'IN_PROGRESS', lifecycle_stage: 'EN_ROUTE' } as never),
      {
        transition: () => advanced('ARRIVED'),
      },
    );
    await user.click(screen.getByTestId('action-primary'));
    expect(screen.getByTestId('action-hint')).toHaveTextContent('Mark arrived? This is logged.');
    await user.click(screen.getByTestId('action-primary'));
    await waitFor(() =>
      expect(screen.getByTestId('action-primary')).toHaveTextContent('Start completion'),
    );
    expect(calls[0]!.body).toEqual({ action: 'advance', stage: 'ARRIVED' });
    expect(view.container.querySelectorAll('[data-variant="primary"]')).toHaveLength(1);
  });

  it('a 409 shows the latest from the server (already recorded on another device)', async () => {
    const { user } = setup(job(), {
      transition: () =>
        Response.json({ error: { code: 'INVALID_TRANSITION', message: 'x' } }, { status: 409 }),
    });
    await user.click(screen.getByTestId('action-primary'));
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByText(DETAIL_COPY.stepInvalid)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByTestId('step-cancel')).not.toBeInTheDocument();
  });

  it('a server error toasts and keeps the confirm so it can be retried; a 401 goes to /login', async () => {
    const a = setup(job(), { transition: () => new Response(null, { status: 500 }) });
    await a.user.click(screen.getByTestId('action-primary'));
    await a.user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByText(DETAIL_COPY.actionFailed)).toBeInTheDocument();
    expect(screen.getByTestId('action-hint')).toHaveTextContent('Mark en route? This is logged.');
    a.view.unmount();
    const b = setup(job(), { transition: () => new Response(null, { status: 401 }) });
    await b.user.click(screen.getByTestId('action-primary'));
    await b.user.click(screen.getByTestId('action-primary'));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
  });

  it('offline is read-only: the step cannot be started', () => {
    setup(job(), { online: false });
    expect(screen.getByTestId('action-primary')).toBeDisabled();
  });
});

describe('T-LIFE-2: Undo within 10 s appends a CORRECTION (FR-6.2, FR-6.3)', () => {
  it('shows Undo after a step; Undo sends the correction for that event and reverts the stage', async () => {
    let n = 0;
    const { user, calls } = setup(
      job({ dispatch_state: 'IN_PROGRESS', lifecycle_stage: 'EN_ROUTE' } as never),
      {
        transition: (body) =>
          body.action === 'advance'
            ? advanced('ARRIVED')
            : (n++, advanced('EN_ROUTE', '00000000-0000-4000-8000-0000000000e2')),
      },
    );
    await user.click(screen.getByTestId('action-primary'));
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByTestId('undo-notice')).toHaveTextContent('Marked arrived.');
    await user.click(screen.getByTestId('undo'));
    await waitFor(() =>
      expect(screen.getByTestId('action-primary')).toHaveTextContent('Mark arrived'),
    );
    expect(calls[1]!.body).toEqual({ action: 'undo', corrects_event_id: EVENT });
    expect(calls[1]!.key).not.toBe(calls[0]!.key);
    expect(screen.queryByTestId('undo-notice')).not.toBeInTheDocument();
    expect(screen.getByText(DETAIL_COPY.undone)).toBeInTheDocument();
    expect(n).toBe(1);
    expect(document.querySelector('[aria-current="step"]')).toHaveAttribute(
      'data-step',
      'EN_ROUTE',
    );
  });

  it('undoing the first step returns to Accepted with no current step', async () => {
    const { user } = setup(job(), {
      transition: (body) =>
        body.action === 'advance'
          ? advanced('EN_ROUTE')
          : advanced(null, '00000000-0000-4000-8000-0000000000e3'),
    });
    await user.click(screen.getByTestId('action-primary'));
    await user.click(screen.getByTestId('action-primary'));
    await user.click(await screen.findByTestId('undo'));
    await waitFor(() => expect(screen.getByTestId('detail-state')).toHaveTextContent('Accepted'));
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Mark en route');
    expect(document.querySelector('[aria-current="step"]')).toBeNull();
  });

  it('the Undo affordance disappears after 10 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { user } = setup(job(), { transition: () => advanced('EN_ROUTE') });
      await user.click(screen.getByTestId('action-primary'));
      await user.click(screen.getByTestId('action-primary'));
      expect(await screen.findByTestId('undo-notice')).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(9_000);
      });
      expect(screen.getByTestId('undo-notice')).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(1_500);
      });
      expect(screen.queryByTestId('undo-notice')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a rejected Undo (409: not the latest any more) shows the latest from the server', async () => {
    const { user } = setup(job(), {
      transition: (body) =>
        body.action === 'advance'
          ? advanced('EN_ROUTE')
          : Response.json({ error: { code: 'INVALID_TRANSITION', message: 'x' } }, { status: 409 }),
    });
    await user.click(screen.getByTestId('action-primary'));
    await user.click(screen.getByTestId('action-primary'));
    await user.click(await screen.findByTestId('undo'));
    expect(await screen.findByText(DETAIL_COPY.stepInvalid)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByTestId('undo-notice')).not.toBeInTheDocument();
  });
});

describe('T-LIFE-4: the stage is server state (FR-6.4)', () => {
  it('a newer server copy of the job (another device advanced it) replaces the screen', () => {
    const view = setup(job());
    expect(screen.getByTestId('detail-state')).toHaveTextContent('Accepted');
    view.view.rerender(
      <ShellProvider
        ports={{
          connectivity: { isOnline: () => true, subscribe: () => () => {} },
          visibility: { isVisible: () => true, subscribe: () => () => {} },
          clock: createServerClock({ now: () => NOW, setTimeout, clearTimeout } as never),
        }}
      >
        <IdentityProvider me={ME}>
          <JobView
            detail={job({
              dispatch_state: 'IN_PROGRESS',
              lifecycle_stage: 'ARRIVED',
              server_time: iso(NOW + 60_000),
            } as never)}
          />
        </IdentityProvider>
      </ShellProvider>,
    );
    expect(screen.getByTestId('detail-state')).toHaveTextContent('Arrived');
    expect(document.querySelector('[aria-current="step"]')).toHaveAttribute('data-step', 'ARRIVED');
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Start completion');
  });
});

describe('LifecycleTracker (FR-6.1) accessibility', () => {
  it('marks done, current and upcoming by glyph and text, is neutral, and is axe clean', async () => {
    const { view } = setup(
      job({ dispatch_state: 'IN_PROGRESS', lifecycle_stage: 'ARRIVED' } as never),
    );
    const steps = [...screen.getByTestId('lifecycle-tracker').querySelectorAll('li')];
    expect(steps.map((s) => s.getAttribute('data-state'))).toEqual(['done', 'current', 'upcoming']);
    expect(steps[0]).toHaveTextContent('✓');
    expect(steps[1]).toHaveTextContent(/●\s*Arrived/);
    expect(steps[1]).toHaveTextContent('current step');
    // Neutral: the tracker never uses the brand or status colors (the view keeps one teal accent).
    expect(screen.getByTestId('lifecycle-tracker').innerHTML).not.toMatch(
      /--status-|bg-brand|text-brand|border-brand/,
    );
    expect(await axeViolations(view.container)).toEqual([]);
  });

  it('a completed job shows every step done; a pending offer shows no tracker', () => {
    const done = setup(job({ dispatch_state: 'COMPLETED' } as never));
    expect(
      [...screen.getByTestId('lifecycle-tracker').querySelectorAll('li')].every(
        (s) => s.getAttribute('data-state') === 'done',
      ),
    ).toBe(true);
    done.view.unmount();
    setup(job({ dispatch_state: 'PENDING', sla_deadline: iso(NOW + 60_000) } as never));
    expect(screen.queryByTestId('lifecycle-tracker')).not.toBeInTheDocument();
  });
});

const E2 = '00000000-0000-4000-8000-0000000000e2';

describe('Idempotency-Key reuse on retry (D12, FR-6.2)', () => {
  it('a thrown error then retry sends the SAME key, and the replayed event restores Undo', async () => {
    let n = 0;
    const { user, calls } = setup(job(), {
      transition: () => {
        if (n++ === 0) throw new TypeError('network');
        return advanced('EN_ROUTE');
      },
    });
    await user.click(screen.getByTestId('action-primary'));
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByText(DETAIL_COPY.actionFailed)).toBeInTheDocument();
    await user.click(screen.getByTestId('action-primary'));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]!.key).toBe(calls[0]!.key);
    expect(await screen.findByTestId('undo-notice')).toBeInTheDocument();
  });

  it('a 5xx then retry reuses the key; a definitive 409 drops it (next tap gets a new key)', async () => {
    const codes = [503, 409, 200];
    const { user, calls } = setup(job(), {
      transition: () => {
        const c = codes.shift()!;
        return c === 200
          ? advanced('EN_ROUTE')
          : Response.json({ error: { code: 'X', message: 'x' } }, { status: c });
      },
    });
    await user.click(screen.getByTestId('action-primary'));
    await user.click(screen.getByTestId('action-primary'));
    await screen.findByText(DETAIL_COPY.actionFailed);
    await user.click(screen.getByTestId('action-primary'));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]!.key).toBe(calls[0]!.key);
    await screen.findByText(DETAIL_COPY.stepInvalid);
    await user.click(screen.getByTestId('action-primary'));
    await user.click(screen.getByTestId('action-primary'));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.key).not.toBe(calls[1]!.key);
  });

  it('a failed Undo retried reuses its key and the same corrected event', async () => {
    let undos = 0;
    const { user, calls } = setup(job(), {
      transition: (body) => {
        if (body.action === 'advance') return advanced('EN_ROUTE');
        if (undos++ === 0) throw new TypeError('network');
        return advanced(null, E2);
      },
    });
    await user.click(screen.getByTestId('action-primary'));
    await user.click(screen.getByTestId('action-primary'));
    await user.click(await screen.findByTestId('undo'));
    await screen.findByText(DETAIL_COPY.actionFailed);
    await user.click(await screen.findByTestId('undo'));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.key).toBe(calls[1]!.key);
    expect(calls[2]!.body).toEqual({ action: 'undo', corrects_event_id: EVENT });
  });

  it('a double tap on Confirm sends one request', async () => {
    let release: (r: Response) => void = () => {};
    const { user, calls } = setup(job(), {
      transition: () => new Promise<Response>((r) => (release = r)),
    });
    await user.click(screen.getByTestId('action-primary'));
    await user.dblClick(screen.getByTestId('action-primary'));
    expect(calls).toHaveLength(1);
    release(advanced('EN_ROUTE'));
    await screen.findByTestId('undo-notice');
  });
});

describe('Undo window and confirm polish', () => {
  it('a second advance restarts the 10 s Undo window for the new event', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let n = 0;
      const { user } = setup(job(), {
        transition: () => (n++ === 0 ? advanced('EN_ROUTE') : advanced('ARRIVED', E2)),
      });
      await user.click(screen.getByTestId('action-primary'));
      await user.click(screen.getByTestId('action-primary'));
      await screen.findByTestId('undo-notice');
      act(() => {
        vi.advanceTimersByTime(8_000);
      });
      await user.click(screen.getByTestId('action-primary'));
      await user.click(screen.getByTestId('action-primary'));
      await waitFor(() =>
        expect(screen.getByTestId('undo-notice')).toHaveTextContent('Marked arrived.'),
      );
      act(() => {
        vi.advanceTimersByTime(7_000); // 15 s after the first, 7 s after the second
      });
      expect(screen.getByTestId('undo-notice')).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(3_500);
      });
      expect(screen.queryByTestId('undo-notice')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Escape cancels the confirm, and the confirm text sits in the persistent live region', async () => {
    const { user, calls } = setup(job());
    const region = screen.getByTestId('action-bar').querySelector('[role="status"]');
    await user.click(screen.getByTestId('action-primary'));
    expect(region).toContainElement(screen.getByTestId('action-hint'));
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Mark en route');
    expect(calls).toHaveLength(0);
  });

  it('refreshes server data after a successful step so dispatch state comes from the server', async () => {
    const { user } = setup(job(), { transition: () => advanced('EN_ROUTE') });
    await user.click(screen.getByTestId('action-primary'));
    await user.click(screen.getByTestId('action-primary'));
    await screen.findByTestId('undo-notice');
    expect(refresh).toHaveBeenCalled();
  });
});
