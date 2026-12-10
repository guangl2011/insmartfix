import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createServerClock, OFFER_UNAVAILABLE_TOAST, type ClockPort } from '@insmartfix/core';
import type { OfferSummary, ScheduleResponse } from '@insmartfix/contracts';
import { isValidIdempotencyKey } from '@insmartfix/contracts';
import { createLocalStorage } from '../adapters';
import { writeCachedDetail } from '../jobs/cache';
import { IdentityProvider, ShellProvider, type ShellPorts } from '../shell';
import {
  ACCEPT_FAILED_TOAST,
  InboxView,
  LOAD_ERROR,
  NOT_SAVED_TOAST,
  OFFLINE_ACTION_TOAST,
} from './InboxView';

const push = vi.fn();
const replace = vi.fn();
const router = { push, replace };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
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

const card = (id: string, minutes: number): OfferSummary =>
  ({
    wo_id: id,
    asset: { id: `a-${id}`, name: `RTU-${id}`, subtype: 'RTU' },
    site: { name: 'Midtown Tower', location: 'Roof' },
    symptom: `Symptom ${id}`,
    wo_source: 'SMART_DISPATCH',
    dispatch_state: 'PENDING',
    lifecycle_stage: null,
    sla_deadline: iso(NOW + minutes * MIN),
    match_score: 0.8,
    match_reason: 'x',
    teaser: { likely_cause: 'contactor' },
    health_score: 50,
    failure_risk: 'MEDIUM',
    last_advanced_at: null,
  }) as unknown as OfferSummary;

const sched = (offers: OfferSummary[]): ScheduleResponse => ({
  server_time: iso(NOW),
  offers,
  active: [],
  voice_bookings: [],
});

/** A manual clock so the 20 s poll is driven by the test, not by wall time. */
function world(opts: { online?: boolean; visible?: boolean } = {}) {
  let t = 0;
  let online = opts.online ?? true;
  let visible = opts.visible ?? true;
  const timers = new Set<{ cb: () => void; at: number }>();
  const onl = new Set<(o: boolean) => void>();
  const vis = new Set<(v: boolean) => void>();
  const clock: ClockPort = {
    now: () => NOW + t,
    setTimeout: (cb, ms) => {
      const h = { cb, at: t + ms };
      timers.add(h);
      return h;
    },
    clearTimeout: (h) => void timers.delete(h as { cb: () => void; at: number }),
  };
  const ports: ShellPorts = {
    connectivity: {
      isOnline: () => online,
      subscribe: (l) => (onl.add(l), () => onl.delete(l)),
    },
    visibility: {
      isVisible: () => visible,
      subscribe: (l) => (vis.add(l), () => vis.delete(l)),
    },
    clock: createServerClock(clock),
  };
  return {
    ports,
    async advance(ms: number) {
      t += ms;
      await act(async () => {
        for (const h of [...timers]) {
          if (h.at > t) continue;
          timers.delete(h);
          h.cb();
        }
      });
    },
    async setOnline(next: boolean) {
      online = next;
      await act(async () => onl.forEach((l) => l(next)));
    },
    async setVisible(next: boolean) {
      visible = next;
      await act(async () => vis.forEach((l) => l(next)));
    },
  };
}

interface Api {
  schedule: () => ScheduleResponse | 'fail' | 'unauthorized';
  accept?: (woId: string, req: Request) => Response | Promise<Response>;
  decline?: (woId: string, req: Request, body: unknown) => Response;
}

function setup(api: Api, w = world(), initial = sched([card('a', 4), card('b', 12)])) {
  const calls = {
    schedule: 0,
    accept: [] as Request[],
    decline: [] as { woId: string; body: unknown; req: Request }[],
  };
  const fetchImpl = async (req: Request) => {
    const path = new URL(req.url).pathname;
    if (path === '/api/v1/me/schedule') {
      calls.schedule += 1;
      const s = api.schedule();
      if (s === 'unauthorized')
        return Response.json({ error: { code: 'UNAUTHENTICATED', message: 'x' } }, { status: 401 });
      return s === 'fail'
        ? Response.json({ error: { code: 'INTERNAL', message: 'x' } }, { status: 503 })
        : Response.json(s);
    }
    const woId = path.split('/').pop()!;
    if (path.startsWith('/api/v1/me/accept/')) {
      calls.accept.push(req.clone());
      return (await api.accept?.(woId, req)) ?? Response.json({ wo_id: woId });
    }
    if (path.startsWith('/api/v1/me/decline/')) {
      const body = await req.clone().json();
      calls.decline.push({ woId, body, req: req.clone() });
      return api.decline?.(woId, req, body) ?? new Response(null, { status: 204 });
    }
    return new Response(null, { status: 404 });
  };
  const view = render(
    <ShellProvider ports={w.ports}>
      <IdentityProvider
        me={{ user_id: 'u1', name: 'Marco', role: 'contractor', tenant_id: 't' } as never}
      >
        <InboxView schedule={initial} sync={{ origin: 'http://app.test', fetchImpl }} />
      </IdentityProvider>
    </ShellProvider>,
  );
  return { w, calls, view, user: userEvent.setup() };
}

const unavailable = () =>
  Response.json(
    { error: { code: 'OFFER_UNAVAILABLE', message: 'x', reason: 'reassigned' } },
    { status: 409 },
  );

beforeEach(() => {
  push.mockClear();
  replace.mockClear();
});

describe('T-INBOX-3: auto-refresh (FR-2.5)', () => {
  it('polls every 20 s and picks up a new offer', async () => {
    let current = sched([card('a', 4)]);
    const { w, calls } = setup({ schedule: () => current }, world(), sched([card('a', 4)]));
    await waitFor(() => expect(calls.schedule).toBe(1)); // immediately on mount
    expect(screen.queryByTestId('offer-c')).not.toBeInTheDocument();
    current = sched([card('a', 4), card('c', 9)]);
    await w.advance(20_000);
    expect(await screen.findByTestId('offer-c')).toBeInTheDocument();
    expect(calls.schedule).toBe(2);
  });

  it('refreshes immediately when the tab becomes visible again, and not while hidden', async () => {
    const { w, calls } = setup({ schedule: () => sched([card('a', 4)]) });
    await waitFor(() => expect(calls.schedule).toBe(1));
    await w.setVisible(false);
    await w.advance(60_000);
    expect(calls.schedule).toBe(1);
    await w.setVisible(true);
    await waitFor(() => expect(calls.schedule).toBe(2));
  });
});

describe('T-INBOX-4: a failed refresh keeps the last list (FR-2.5, FR-2.7)', () => {
  it('shows the error with Retry above the list; Retry clears it', async () => {
    let fail = true;
    const { user } = setup({
      schedule: () => (fail ? 'fail' : sched([card('a', 4), card('b', 12)])),
    });
    expect(await screen.findByTestId('inbox-error')).toHaveTextContent(LOAD_ERROR);
    expect(screen.getByTestId('offer-a')).toBeInTheDocument(); // the server-rendered list stays
    expect(screen.getByTestId('offer-b')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByTestId('inbox-error')).not.toBeInTheDocument());
    expect(screen.getByTestId('offer-a')).toBeInTheDocument();
  });

  it('keeps the polled list when a later poll fails', async () => {
    let n = 0;
    const { w } = setup({
      schedule: () => (++n === 1 ? sched([card('a', 4), card('z', 30)]) : 'fail'),
    });
    expect(await screen.findByTestId('offer-z')).toBeInTheDocument();
    await w.advance(20_000);
    expect(await screen.findByTestId('inbox-error')).toBeInTheDocument();
    expect(screen.getByTestId('offer-z')).toBeInTheDocument();
  });
});

describe('Accept (FR-4.1) and the stale-offer race (T-INBOX-5, FR-2.6)', () => {
  it('sends one valid Idempotency-Key to the me route, then opens the job', async () => {
    const { user, calls } = setup({ schedule: () => sched([card('a', 4), card('b', 12)]) });
    await user.click(await screen.findByTestId('offer-a-accept'));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/jobs/a'));
    expect(calls.accept).toHaveLength(1);
    expect(isValidIdempotencyKey(calls.accept[0]!.headers.get('idempotency-key')!)).toBe(true);
    expect(new URL(calls.accept[0]!.url).pathname).toBe('/api/v1/me/accept/a');
  });

  it('shows Accepting… and disables the other actions until the server answers', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const { user } = setup({
      schedule: () => sched([card('a', 4), card('b', 12)]),
      accept: async () => {
        await held;
        return Response.json({ wo_id: 'a' });
      },
    });
    const button = await screen.findByTestId('offer-a-accept');
    await user.click(button);
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveTextContent('Accepting…');
    expect(screen.getByTestId('offer-b-accept')).toBeDisabled();
    expect(screen.getByTestId('offer-a-decline')).toBeDisabled();
    release();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/jobs/a'));
  });

  it('409 OFFER_UNAVAILABLE shows the toast and the card leaves on the refresh', async () => {
    let gone = false;
    const { user } = setup({
      schedule: () => sched(gone ? [card('b', 12)] : [card('a', 4), card('b', 12)]),
      accept: () => {
        gone = true;
        return unavailable();
      },
    });
    await user.click(await screen.findByTestId('offer-a-accept'));
    expect(await screen.findByText(OFFER_UNAVAILABLE_TOAST)).toBeInTheDocument();
    expect(OFFER_UNAVAILABLE_TOAST).toBe("This offer just expired — it's been reassigned");
    await waitFor(() => expect(screen.queryByTestId('offer-a')).not.toBeInTheDocument());
    expect(screen.getByTestId('offer-b')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('a server error on accept toasts and keeps the card', async () => {
    const { user } = setup({
      schedule: () => sched([card('a', 4)]),
      accept: () => new Response(null, { status: 500 }),
    });
    await user.click(await screen.findByTestId('offer-a-accept'));
    expect(await screen.findByText(ACCEPT_FAILED_TOAST)).toBeInTheDocument();
    expect(screen.getByTestId('offer-a')).toBeInTheDocument();
  });

  it('a failed accept retried reuses the Idempotency-Key; a definitive answer drops it', async () => {
    const codes = [503, 409, 200];
    const { user, calls } = setup({
      schedule: () => sched([card('a', 4)]),
      accept: () => {
        const c = codes.shift()!;
        return c === 200
          ? Response.json({ wo_id: 'a' })
          : c === 409
            ? unavailable()
            : new Response(null, { status: c });
      },
    });
    await user.click(await screen.findByTestId('offer-a-accept'));
    await screen.findByText(ACCEPT_FAILED_TOAST);
    await user.click(await screen.findByTestId('offer-a-accept'));
    await waitFor(() => expect(calls.accept).toHaveLength(2));
    expect(calls.accept[1]!.headers.get('idempotency-key')).toBe(
      calls.accept[0]!.headers.get('idempotency-key'),
    );
    await screen.findByText(OFFER_UNAVAILABLE_TOAST);
    await user.click(await screen.findByTestId('offer-a-accept'));
    await waitFor(() => expect(calls.accept).toHaveLength(3));
    expect(calls.accept[2]!.headers.get('idempotency-key')).not.toBe(
      calls.accept[1]!.headers.get('idempotency-key'),
    );
  });

  it('exactly one Accept per view is the brand primary: the soonest offer', async () => {
    setup({ schedule: () => sched([card('a', 4), card('b', 12)]) });
    expect(await screen.findByTestId('offer-a-accept')).toHaveAttribute('data-variant', 'primary');
    expect(screen.getByTestId('offer-b-accept')).toHaveAttribute('data-variant', 'secondary');
    expect(document.querySelectorAll('[data-variant="primary"]')).toHaveLength(1);
  });
});

describe('T-DEC-1: decline (FR-4.2)', () => {
  it('sends the chosen reason and note', async () => {
    const { user, calls } = setup({ schedule: () => sched([card('a', 4)]) });
    await user.click(await screen.findByTestId('offer-a-decline'));
    const sheet = await screen.findByRole('dialog', { name: 'Decline offer?' });
    await user.click(within(sheet).getByTestId('decline-reason-too_far'));
    expect(within(sheet).getByTestId('decline-reason-too_far')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.type(within(sheet).getByTestId('decline-note'), '  Out of area  ');
    await user.click(within(sheet).getByTestId('decline-confirm'));
    await waitFor(() => expect(calls.decline).toHaveLength(1));
    expect(calls.decline[0]!.woId).toBe('a');
    expect(calls.decline[0]!.body).toEqual({ reason: 'too_far', note: 'Out of area' });
    expect(isValidIdempotencyKey(calls.decline[0]!.req.headers.get('idempotency-key')!)).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('Skip declines in one tap with no reason', async () => {
    const { user, calls } = setup({ schedule: () => sched([card('a', 4)]) });
    await user.click(await screen.findByTestId('offer-a-decline'));
    await user.click(await screen.findByTestId('decline-skip'));
    await waitFor(() => expect(calls.decline).toHaveLength(1));
    expect(calls.decline[0]!.body).toEqual({});
  });

  it('is dismissible by Escape and Close, without declining', async () => {
    const { user, calls } = setup({ schedule: () => sched([card('a', 4)]) });
    await user.click(await screen.findByTestId('offer-a-decline'));
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByTestId('offer-a-decline'));
    await user.click(within(await screen.findByRole('dialog')).getByText('Close'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls.decline).toHaveLength(0);
  });

  it('a 409 on decline closes the sheet with the same toast', async () => {
    const { user } = setup({
      schedule: () => sched([card('a', 4)]),
      decline: () => unavailable(),
    });
    await user.click(await screen.findByTestId('offer-a-decline'));
    await user.click(await screen.findByTestId('decline-skip'));
    expect(await screen.findByText(OFFER_UNAVAILABLE_TOAST)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('FR-4.2: a declined offer leaves at once and the sheet starts clean', () => {
  it('removes the card on a 2xx before any refresh, even if a poll still lists it', async () => {
    // The server keeps listing the offer (as a stale in-flight poll would).
    const { user } = setup({ schedule: () => sched([card('a', 4), card('b', 12)]) });
    await user.click(await screen.findByTestId('offer-a-decline'));
    await user.click(await screen.findByTestId('decline-skip'));
    await waitFor(() => expect(screen.queryByTestId('offer-a')).not.toBeInTheDocument());
    expect(screen.getByTestId('offer-b')).toBeInTheDocument();
  });

  it('reopens with no chip or note left over from the last decline', async () => {
    const { user } = setup({ schedule: () => sched([card('a', 4), card('b', 12)]) });
    await user.click(await screen.findByTestId('offer-a-decline'));
    await user.click(await screen.findByTestId('decline-reason-too_far'));
    await user.type(screen.getByTestId('decline-note'), 'old note');
    await user.click(screen.getByTestId('decline-confirm'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByTestId('offer-b-decline'));
    expect(await screen.findByTestId('decline-reason-too_far')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByTestId('decline-note')).toHaveValue('');
  });

  it('a failed decline keeps the sheet open and the card in place', async () => {
    const { user } = setup({
      schedule: () => sched([card('a', 4)]),
      decline: () => new Response(null, { status: 500 }),
    });
    await user.click(await screen.findByTestId('offer-a-decline'));
    await user.click(await screen.findByTestId('decline-skip'));
    expect(await screen.findByText("Couldn't decline this offer. Try again.")).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByTestId('offer-a')).toBeInTheDocument();
  });
});

describe('decline key reuse (D12)', () => {
  it('a failed decline retried with the same body reuses the key', async () => {
    let n = 0;
    const { user, calls } = setup({
      schedule: () => sched([card('a', 4)]),
      decline: () =>
        n++ === 0 ? new Response(null, { status: 503 }) : new Response(null, { status: 204 }),
    });
    await user.click(await screen.findByTestId('offer-a-decline'));
    await user.click(await screen.findByTestId('decline-skip'));
    await screen.findByText("Couldn't decline this offer. Try again.");
    await user.click(screen.getByTestId('decline-skip'));
    await waitFor(() => expect(calls.decline).toHaveLength(2));
    expect(calls.decline[1]!.req.headers.get('idempotency-key')).toBe(
      calls.decline[0]!.req.headers.get('idempotency-key'),
    );
  });
});

describe('FR-1.2: a 401 signs the user out of the inbox', () => {
  it('goes to /login and stops polling', async () => {
    let n = 0;
    const { w, calls } = setup({
      schedule: () => {
        n += 1;
        return n === 1 ? sched([card('a', 4)]) : 'unauthorized';
      },
    });
    await waitFor(() => expect(calls.schedule).toBe(1));
    await w.advance(20_000);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    const polled = calls.schedule;
    await w.advance(120_000);
    expect(calls.schedule).toBe(polled);
  });
});

describe('accessible names (label in name)', () => {
  it('each card has distinct Accept and Decline names that contain the visible text', async () => {
    setup({ schedule: () => sched([card('a', 4), card('b', 12)]) });
    const a = await screen.findByTestId('offer-a-accept');
    expect(a).toHaveAccessibleName('Accept offer: RTU-a');
    expect(screen.getByTestId('offer-b-accept')).toHaveAccessibleName('Accept offer: RTU-b');
    expect(screen.getByTestId('offer-a-decline')).toHaveAccessibleName('Decline offer: RTU-a');
  });
});

describe('T-INBOX-8: offline is read-only (FR-2.7)', () => {
  it('disables Accept and Decline while offline and re-enables them online', async () => {
    const { w } = setup({ schedule: () => sched([card('a', 4)]) }, world({ online: false }));
    expect(await screen.findByTestId('offer-a-accept')).toBeDisabled();
    expect(screen.getByTestId('offer-a-decline')).toBeDisabled();
    await w.setOnline(true);
    await waitFor(() => expect(screen.getByTestId('offer-a-accept')).toBeEnabled());
    expect(screen.getByTestId('offer-a-decline')).toBeEnabled();
  });

  it('keeps the list readable and the card links working offline', async () => {
    setup({ schedule: () => sched([card('a', 4)]) }, world({ online: false }));
    expect(await screen.findByRole('link', { name: /RTU-a/ })).toHaveAttribute('href', '/jobs/a');
    expect(OFFLINE_ACTION_TOAST).toMatch(/connection/);
  });
});

describe('a11y: only the soonest countdown announces (T-A11Y-2)', () => {
  it('the soonest card is a polite live region, the others are not', async () => {
    setup({ schedule: () => sched([card('a', 4), card('b', 12)]) });
    expect(await screen.findByTestId('offer-a-sla')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByTestId('offer-b-sla')).toHaveAttribute('aria-live', 'off');
  });
});

describe('T-WO-6: opening a job offline reads the last packet in place (FR-3.8)', () => {
  const cachedJob = () =>
    ({
      ...card('a', 4),
      server_time: iso(NOW),
      match_reason: 'x',
      decision: null,
      pre_diagnostic_available: false,
      packet: null,
      lifecycle_history: [],
      predicted_failure_code: null,
    }) as never;

  beforeEach(() => localStorage.clear());

  it('shows the cached job without navigating, and Back returns to the inbox', async () => {
    await writeCachedDetail(createLocalStorage(), 'u1', cachedJob());
    const { user } = setup({ schedule: () => sched([card('a', 4)]) }, world({ online: false }));
    await user.click(await screen.findByRole('link', { name: /RTU-a/ }));
    expect(await screen.findByTestId('detail-stale')).toHaveTextContent(
      "You're offline. Showing the last packet you loaded.",
    );
    expect(screen.getByTestId('detail-header')).toHaveTextContent('RTU-a');
    expect(screen.getByTestId('action-primary')).toBeDisabled();
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByTestId('detail-back')).toHaveFocus(); // focus moves into the in-place view
    await user.click(screen.getByTestId('detail-back'));
    expect(await screen.findByTestId('offer-a')).toBeInTheDocument();
    // ...and returns to the card that was tapped
    await waitFor(() => expect(screen.getByRole('link', { name: /RTU-a/ })).toHaveFocus());
    expect(screen.queryByTestId('detail-stale')).not.toBeInTheDocument();
  });

  it('leaves ctrl/meta/middle clicks to the browser while offline', async () => {
    await writeCachedDetail(createLocalStorage(), 'u1', cachedJob());
    setup({ schedule: () => sched([card('a', 4)]) }, world({ online: false }));
    const link = await screen.findByRole('link', { name: /RTU-a/ });
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(fireEvent.click(link, { metaKey: true })).toBe(true);
    expect(fireEvent.click(link, { button: 1 })).toBe(true);
    expect(screen.queryByTestId('detail-stale')).not.toBeInTheDocument();
  });

  it('says so when this device holds nothing for that job', async () => {
    const { user } = setup({ schedule: () => sched([card('a', 4)]) }, world({ online: false }));
    await user.click(await screen.findByRole('link', { name: /RTU-a/ }));
    expect(await screen.findByText(NOT_SAVED_TOAST)).toBeInTheDocument();
    expect(screen.queryByTestId('job-screen')).not.toBeInTheDocument();
  });

  it('online, the card link navigates normally (not intercepted)', async () => {
    await writeCachedDetail(createLocalStorage(), 'u1', cachedJob());
    setup({ schedule: () => sched([card('a', 4)]) });
    const link = await screen.findByRole('link', { name: /RTU-a/ });
    const notPrevented = fireEvent.click(link);
    expect(notPrevented).toBe(true);
    expect(screen.queryByTestId('detail-stale')).not.toBeInTheDocument();
  });

  it('when the connection returns, the in-place copy offers a reload that opens the job for real', async () => {
    await writeCachedDetail(createLocalStorage(), 'u1', cachedJob());
    const { user, w } = setup({ schedule: () => sched([card('a', 4)]) }, world({ online: false }));
    await user.click(await screen.findByRole('link', { name: /RTU-a/ }));
    await screen.findByTestId('detail-stale');
    await w.setOnline(true);
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(push).toHaveBeenCalledWith('/jobs/a');
  });
});
