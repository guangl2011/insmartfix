import { act, render, screen, within } from '@testing-library/react';
import { createServerClock, type ClockPort } from '@insmartfix/core';
import type { OfferSummary, ScheduleResponse } from '@insmartfix/contracts';
import { axeViolations } from '../../test/axe';
import { ShellProvider, type ShellPorts } from '../shell';
import { EMPTY_OFFERS, InboxView } from './InboxView';

const router = { push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));

const NOW = Date.parse('2026-12-10T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const MIN = 60_000;

const card = (id: string, extra: Partial<OfferSummary> = {}): OfferSummary =>
  ({
    wo_id: id,
    asset: { id: `a-${id}`, name: `RTU-${id}`, subtype: 'RTU' },
    site: { name: 'Midtown Tower', location: 'Roof' },
    symptom: `Symptom ${id}`,
    wo_source: 'SMART_DISPATCH',
    dispatch_state: 'PENDING',
    lifecycle_stage: null,
    sla_deadline: iso(NOW + 12 * MIN),
    match_score: 0.82,
    match_reason: 'x',
    teaser: { likely_cause: 'compressor contactor' },
    health_score: 44,
    failure_risk: 'HIGH',
    last_advanced_at: null,
    ...extra,
  }) as unknown as OfferSummary;

const schedule = (s: Partial<ScheduleResponse> = {}): ScheduleResponse => ({
  server_time: iso(NOW),
  offers: [],
  active: [],
  voice_bookings: [],
  ...s,
});

function ports(opts: { online?: boolean; deviceOffsetMs?: number } = {}) {
  let online = opts.online ?? true;
  const listeners = new Set<(o: boolean) => void>();
  const device: ClockPort = {
    now: () => NOW + (opts.deviceOffsetMs ?? 0),
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
  };
  const value: ShellPorts = {
    connectivity: {
      isOnline: () => online,
      subscribe: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    },
    visibility: { isVisible: () => true, subscribe: () => () => {} },
    clock: createServerClock(device),
  };
  return {
    value,
    setOnline(next: boolean) {
      online = next;
      act(() => listeners.forEach((l) => l(next)));
    },
  };
}

// The server-rendered schedule is also what the poller sees, so these tests stay deterministic.
const view = (s: ScheduleResponse, p = ports()) =>
  render(
    <ShellProvider ports={p.value}>
      <InboxView
        schedule={s}
        sync={{ origin: 'http://app.test', fetchImpl: async () => Response.json(s) }}
      />
    </ShellProvider>,
  );

describe('T-INBOX-1: ordering (FR-2.2)', () => {
  it('lists offers soonest deadline first and active jobs most recently advanced first', () => {
    view(
      schedule({
        offers: [
          card('b-late', { sla_deadline: iso(NOW + 30 * MIN) }),
          card('a-soon', { sla_deadline: iso(NOW + 3 * MIN) }),
          card('c-mid', { sla_deadline: iso(NOW + 10 * MIN) }),
        ],
        active: [
          card('old', { dispatch_state: 'ACCEPTED', last_advanced_at: iso(NOW - 60 * MIN) }),
          card('new', {
            dispatch_state: 'IN_PROGRESS',
            lifecycle_stage: 'EN_ROUTE',
            last_advanced_at: iso(NOW - MIN),
          }),
        ],
      }),
    );
    const offers = within(screen.getByRole('region', { name: /Offers/ })).getAllByRole('article');
    expect(offers.map((a) => a.dataset.testid)).toEqual([
      'offer-a-soon',
      'offer-c-mid',
      'offer-b-late',
    ]);
    const active = within(screen.getByRole('region', { name: /Active/ })).getAllByRole('article');
    expect(active.map((a) => a.dataset.testid)).toEqual(['offer-new', 'offer-old']);
  });
});

describe('T-INBOX-2: cards in the inbox (FR-2.3, FR-2.8)', () => {
  it('offers carry a countdown and link to the job; status color stays inside the risk line', () => {
    const { container } = view(schedule({ offers: [card('o1')] }));
    expect(screen.getByTestId('offer-o1-sla')).toHaveTextContent('12m left');
    expect(screen.getByRole('link')).toHaveAttribute('href', '/jobs/o1');
    // eslint-disable-next-line insmartfix/no-status-color -- this test asserts the scale stays in the risk line
    for (const el of container.querySelectorAll('[style*="--status-"]'))
      expect(screen.getByTestId('offer-o1-risk')).toContainElement(el as HTMLElement);
  });

  it('active cards show the stage and open the detail, with no countdown or actions', () => {
    view(
      schedule({
        active: [
          card('j1', {
            dispatch_state: 'IN_PROGRESS',
            lifecycle_stage: 'ARRIVED',
            last_advanced_at: iso(NOW),
          }),
        ],
      }),
    );
    expect(screen.getByTestId('offer-j1-stage')).toHaveTextContent('Arrived');
    expect(screen.queryByTestId('offer-j1-sla')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/jobs/j1');
  });
});

describe('T-INBOX-6: empty states (FR-2.7)', () => {
  it('shows the exact empty-offers copy and collapses an empty Active group', () => {
    view(schedule());
    expect(screen.getByTestId('empty-offers').closest('li')).not.toBeNull(); // valid list markup
    expect(screen.getByTestId('empty-offers')).toHaveTextContent(
      "No open offers right now. We'll show new dispatch here the moment it arrives.",
    );
    expect(EMPTY_OFFERS).toBe(
      "No open offers right now. We'll show new dispatch here the moment it arrives.",
    );
    expect(screen.queryByRole('heading', { name: /Active/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Voice/ })).not.toBeInTheDocument();
  });

  it('keeps the Offers group with its empty state when only active jobs exist', () => {
    view(
      schedule({
        active: [card('j1', { dispatch_state: 'ACCEPTED', last_advanced_at: iso(NOW) })],
      }),
    );
    expect(screen.getByRole('heading', { name: /Offers/ })).toBeInTheDocument();
    expect(screen.getByTestId('empty-offers')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Active/ })).toBeInTheDocument();
  });

  it('renders a voice group only when the contract returns voice bookings', () => {
    view(schedule({ voice_bookings: [card('v1', { wo_source: 'VOICE' as never })] }));
    expect(screen.getByRole('heading', { name: /Voice bookings/ })).toBeInTheDocument();
  });
});

describe('T-INBOX-8: offline read-only cards (FR-2.7)', () => {
  it('dims every card while offline and restores them when the connection returns', () => {
    const p = ports({ online: false });
    view(
      schedule({ offers: [card('o1')], active: [card('j1', { dispatch_state: 'ACCEPTED' })] }),
      p,
    );
    for (const a of screen.getAllByRole('article'))
      expect(a).toHaveAttribute('aria-disabled', 'true');
    p.setOnline(true);
    for (const a of screen.getAllByRole('article')) expect(a).not.toHaveAttribute('aria-disabled');
  });
});

describe('T-SLA-2: a wrong device clock does not skew the countdown (FR-2.4)', () => {
  it.each([+5 * MIN, -5 * MIN])('device %i ms off still reads the server time', (offset) => {
    view(
      schedule({ offers: [card('o1', { sla_deadline: iso(NOW + 12 * MIN) })] }),
      ports({ deviceOffsetMs: offset }),
    );
    expect(screen.getByTestId('offer-o1-sla')).toHaveTextContent('12m left');
  });

  it('counts down as time passes', () => {
    vi.useFakeTimers({ now: NOW });
    try {
      const p = ports();
      p.value.clock = createServerClock({
        now: () => Date.now(),
        setTimeout: (cb, ms) => setTimeout(cb, ms),
        clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
      });
      view(schedule({ offers: [card('o1', { sla_deadline: iso(NOW + 5 * MIN + 30_000) })] }), p);
      expect(screen.getByTestId('offer-o1-sla')).toHaveTextContent('6m left');
      act(() => {
        vi.advanceTimersByTime(40_000);
      });
      expect(screen.getByTestId('offer-o1-sla')).toHaveTextContent('5m left');
      act(() => {
        vi.advanceTimersByTime(5 * MIN);
      });
      expect(screen.getByTestId('offer-o1-sla')).toHaveTextContent('Expiring');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('T-A11Y-1 / T-A11Y-2 (inbox slice)', () => {
  it('has labeled groups, announces the countdown, and is axe clean', async () => {
    const { container } = view(
      schedule({
        offers: [card('o1')],
        active: [
          card('j1', {
            dispatch_state: 'IN_PROGRESS',
            lifecycle_stage: 'EN_ROUTE',
            last_advanced_at: iso(NOW),
          }),
        ],
      }),
    );
    expect(screen.getByRole('region', { name: /Offers/ })).toBeInTheDocument();
    expect(screen.getByText('Time to accept: 12 minutes left')).toBeInTheDocument();
    expect(screen.getAllByText(/High risk/).length).toBeGreaterThan(0);
    expect(await axeViolations(container)).toEqual([]);
  });
});
