/**
 * M5-T6: work-order detail. T-WO-1, T-WO-2, T-WO-3, T-WO-5, T-WO-6, T-ACC-1 (FR-3.1 to FR-3.8,
 * FR-4.1), plus the ergonomics and accessibility of each state.
 */
import { mockToken, WO } from '@insmartfix/contracts/mocks';
import { OFFER_UNAVAILABLE_TOAST } from '@insmartfix/core';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { DETAIL_COPY } from '../../app/jobs/[id]';
import type { AppFetch } from '../../src/data';
import { NO_HISTORY_COPY } from '../../src/detail/PacketSections';
import { primaryAction } from '../../src/detail/primaryAction';
import { ergonomicsViolations, statusColorLeaks, statusColorUses } from '../helpers/ergo';
import { appRoutes } from '../helpers/router';
import { createTestServices, gate, type TestServiceOptions } from '../helpers/services';
import { seedSession } from '../helpers/session';

async function openJob(woId: string, opts: TestServiceOptions = {}, offline = false) {
  const t = createTestServices(opts);
  if (offline) t.connectivity.set(false);
  seedSession(t.mock);
  await renderRouter(appRoutes(t.services), { initialUrl: `/jobs/${woId}` });
  return t;
}
const ready = () => screen.findByTestId('detail-header');
const primaries = () => screen.queryAllByTestId('primary-action');

describe('decision summary (T-WO-1)', () => {
  it('T-WO-1 renders health (band, number, label), risk, cause and action', async () => {
    await openJob(WO.rtu12m);
    await ready();
    const header = screen.getByTestId('detail-header');
    expect(within(header).getByText('RTU-04')).toBeOnTheScreen();
    expect(within(header).getByText(/Midtown Tower, Roof, north bay/)).toBeOnTheScreen();
    expect(within(header).getByText('Not cooling; tenants on 32 report 81°F')).toBeOnTheScreen();
    expect(screen.getByTestId('detail-state')).toHaveAccessibleName('Status: Pending');
    expect(screen.getByTestId('detail-sla')).toHaveTextContent(/12m left/);

    const summary = screen.getByTestId('decision-summary');
    expect(within(summary).getByLabelText('Health score 44 of 100, High')).toBeOnTheScreen();
    expect(within(summary).getByText('Health 44')).toBeOnTheScreen();
    expect(within(summary).getByLabelText('Failure risk: High risk')).toBeOnTheScreen();
    expect(
      within(summary).getByText(/Compressor contactor failing — coil resistance drift/),
    ).toBeOnTheScreen();
    expect(
      within(summary).getByText('Replace contactor; verify phase balance before restart'),
    ).toBeOnTheScreen();
    // Status color only on the risk line, and always with its text (NFR-4).
    expect(statusColorUses(screen.container).length).toBeGreaterThan(0);
    expect(statusColorLeaks(screen.container)).toEqual([]);
  });

  it('T-WO-1 the confidence line expands to the evidence and collapses again', async () => {
    await openJob(WO.rtu12m);
    await ready();
    expect(screen.queryByTestId('decision-evidence')).toBeNull();
    const toggle = screen.getByTestId('decision-evidence-toggle');
    expect(toggle).toHaveTextContent(/Based on 3 recent events \+ 2 active insights/);
    expect(toggle).toBeCollapsed();

    await fireEvent.press(toggle);
    const evidence = screen.getByTestId('decision-evidence');
    expect(
      within(evidence).getByText(/Compressor short-cycling \(6 starts\/h\)/),
    ).toBeOnTheScreen();
    expect(within(evidence).getByText(/Phase imbalance 3.1% on L2/)).toBeOnTheScreen();
    expect(screen.getByTestId('decision-evidence-toggle')).toBeExpanded();

    await fireEvent.press(screen.getByTestId('decision-evidence-toggle'));
    expect(screen.queryByTestId('decision-evidence')).toBeNull();
  });
});

describe('packet (T-WO-2, T-WO-3)', () => {
  it('T-WO-2 all five packet sections render for RTU-04', async () => {
    await openJob(WO.rtu12m);
    await ready();
    const identity = screen.getByTestId('packet-identity');
    expect(within(identity).getByText('RTU-04 · RTU')).toBeOnTheScreen();
    expect(within(identity).getByText('Carrier 48TC')).toBeOnTheScreen();
    expect(within(identity).getByText('Installed 2014')).toBeOnTheScreen();
    expect(within(identity).getByText('Midtown Tower Roof')).toBeOnTheScreen();
    expect(within(identity).getByText('Rooftop unit, floors 30–34')).toBeOnTheScreen();

    const events = screen.getByTestId('packet-events');
    expect(within(events).getByText('Compressor short-cycling (6 starts/h)')).toBeOnTheScreen();
    expect(within(events).getByText('alarm · 2 days ago')).toBeOnTheScreen();
    expect(within(events).getAllByText(/ago$/).length).toBe(3);

    const maintenance = screen.getByTestId('packet-maintenance');
    expect(within(maintenance).getByText('Quarterly PM, filters replaced')).toBeOnTheScreen();
    expect(within(maintenance).getByText('Rossi HVAC · 4 months ago')).toBeOnTheScreen();

    const insights = screen.getByTestId('packet-insights');
    expect(within(insights).getByText('82% confidence')).toBeOnTheScreen();
    expect(within(insights).getByText(/Phase imbalance 3.1% on L2/)).toBeOnTheScreen();

    const parts = screen.getByTestId('packet-parts');
    expect(within(parts).getByText('1× Compressor contactor, 3-pole 40 A')).toBeOnTheScreen();
    expect(within(parts).getByText('CNT-3P-40A · 82% likely')).toBeOnTheScreen();
    expect(screen.queryByTestId('packet-no-history')).toBeNull();
  });

  it('T-WO-2 a contractor response carries no ranked candidates (FR-3.5)', async () => {
    const t = await openJob(WO.rtu12m);
    await ready();
    const res = await t.services.fetch(
      new Request('http://api.test/v1/workorders/' + WO.rtu12m, {
        headers: { Authorization: 'Bearer ' + (await tokenOf(t)) },
      }),
    );
    expect(JSON.stringify(await res.json())).not.toContain('ranked_candidates');
    expect(screen.queryByText(/rank/i)).toBeNull();
  });

  it('T-WO-3 the no-packet fallback for AHU-NEW-01: exact copy, no empty boxes, no cause', async () => {
    await openJob(WO.ahu4m);
    await ready();
    expect(within(screen.getByTestId('detail-header')).getByText('AHU-NEW-01')).toBeOnTheScreen();
    expect(screen.getByText(NO_HISTORY_COPY)).toBeOnTheScreen();
    expect(NO_HISTORY_COPY).toBe(
      "No history on this asset yet. Proceed with the reported symptom and your own inspection — this job will start building the asset's record.",
    );
    for (const id of [
      'decision-summary',
      'decision-cause',
      'decision-action',
      'packet-identity',
      'packet-events',
      'packet-maintenance',
      'packet-insights',
      'packet-parts',
    ])
      expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.queryByText(/Probable cause/)).toBeNull();
    expect(screen.queryByText(/Failure risk/)).toBeNull();
    // The symptom is still there for the contractor to work from.
    expect(screen.getByText('Rattling noise from supply fan')).toBeOnTheScreen();
    expect(ergonomicsViolations(screen.container)).toEqual([]);
  });
});

describe('sticky action bar (T-WO-5)', () => {
  it('T-WO-5 exactly one primary per state (table)', () => {
    const cases: [Parameters<typeof primaryAction>[0], string | null][] = [
      [{ dispatch_state: 'PENDING', lifecycle_stage: null }, 'Accept'],
      [{ dispatch_state: 'ACCEPTED', lifecycle_stage: null }, 'Mark en route'],
      [{ dispatch_state: 'IN_PROGRESS', lifecycle_stage: 'EN_ROUTE' }, 'Mark arrived'],
      [{ dispatch_state: 'IN_PROGRESS', lifecycle_stage: 'ARRIVED' }, 'Start completion'],
      [{ dispatch_state: 'COMPLETED', lifecycle_stage: 'ARRIVED' }, null],
      [{ dispatch_state: 'UNDISPATCHED', lifecycle_stage: null }, null],
    ];
    for (const [wo, label] of cases) expect(primaryAction(wo)?.label ?? null).toBe(label);
  });

  it('T-WO-5 an offer shows Accept as the only primary, with Decline beside it', async () => {
    await openJob(WO.rtu12m);
    await ready();
    expect(primaries()).toHaveLength(1);
    expect(within(screen.getByTestId('action-bar')).getByText('Accept')).toBeOnTheScreen();
    expect(screen.getByTestId('detail-decline')).toBeOnTheScreen();
  });

  it.each([
    [WO.accepted, 'Mark en route'],
    [WO.arrived, 'Start completion'],
  ])('T-WO-5 %s shows %s as the only primary and no Decline', async (wo, label) => {
    await openJob(wo);
    await ready();
    expect(primaries()).toHaveLength(1);
    expect(within(screen.getByTestId('action-bar')).getByText(label)).toBeOnTheScreen();
    expect(screen.queryByTestId('detail-decline')).toBeNull();
  });

  it('T-WO-5 the bar is pinned outside the scrolling content and respects the safe area', async () => {
    await openJob(WO.rtu12m);
    await ready();
    const scroll = screen.getByTestId('detail-scroll');
    expect(within(scroll).queryByTestId('action-bar')).toBeNull();
    expect(screen.getByTestId('action-bar')).toBeOnTheScreen();
    expect(ergonomicsViolations(screen.container)).toEqual([]);
  });
});

describe('states (T-WO-6)', () => {
  it('T-WO-6 shows a skeleton while loading, never a spinner', async () => {
    const g = gate('/workorders/');
    await openJob(WO.rtu12m, { wrapFetch: g.wrap });
    expect(await screen.findByTestId('detail-skeleton')).toBeOnTheScreen();
    expect(screen.getAllByLabelText('Loading').length).toBe(3);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByTestId('action-bar')).toBeNull();
    g.release();
    await ready();
    expect(screen.queryByTestId('detail-skeleton')).toBeNull();
  });

  it('T-WO-6 a load failure shows the error with Retry, then recovers', async () => {
    const t = createTestServices();
    seedSession(t.mock);
    t.mock.scenarios.failNext(503, 1, { path: '/workorders/' });
    await renderRouter(appRoutes(t.services), { initialUrl: `/jobs/${WO.rtu12m}` });
    expect(await screen.findByText(DETAIL_COPY.loadFailed)).toBeOnTheScreen();
    expect(screen.queryByTestId('action-bar')).toBeNull();
    expect(ergonomicsViolations(screen.container)).toEqual([]);
    await fireEvent.press(screen.getByTestId('detail-error-retry'));
    await ready();
    expect(screen.queryByTestId('detail-error')).toBeNull();
  });

  it('T-WO-6 losing the connection keeps the packet on screen with a banner, read-only', async () => {
    const t = await openJob(WO.rtu12m);
    await ready();
    await act(async () => {
      t.connectivity.set(false);
    });
    expect(await screen.findByTestId('detail-offline')).toHaveAccessibleName(DETAIL_COPY.offline);
    expect(screen.getByTestId('decision-summary')).toBeOnTheScreen();
    expect(screen.getByTestId('primary-action')).toBeDisabled();
    expect(screen.getByTestId('detail-decline')).toBeDisabled();
    expect(ergonomicsViolations(screen.container)).toEqual([]);

    await act(async () => {
      t.connectivity.set(true);
    });
    await waitFor(() => expect(screen.queryByTestId('detail-offline')).toBeNull());
    expect(screen.getByTestId('primary-action')).toBeEnabled();
  });

  it('T-WO-6 opened offline, the last fetched packet is shown from the device', async () => {
    const first = await openJob(WO.rtu12m);
    await ready();
    await screen.unmount();

    const t = createTestServices({ storage: first.storage, mock: first.mock });
    t.connectivity.set(false);
    seedSession(t.mock);
    await renderRouter(appRoutes(t.services), { initialUrl: `/jobs/${WO.rtu12m}` });
    await ready();
    expect(screen.getByTestId('detail-offline')).toBeOnTheScreen();
    expect(screen.getByTestId('packet-parts')).toBeOnTheScreen();
    expect(screen.getByTestId('decision-summary')).toBeOnTheScreen();
  });

  it('T-WO-6 offline with nothing saved is an error with Retry, not a blank screen', async () => {
    await openJob(WO.rtu12m, {}, true);
    expect(await screen.findByText(DETAIL_COPY.loadFailed)).toBeOnTheScreen();
    expect(screen.getByTestId('detail-error-retry')).toBeOnTheScreen();
  });

  it("a work order that is not the caller's says so and leads back to the inbox", async () => {
    await openJob(WO.anaOffer);
    expect(await screen.findByText(DETAIL_COPY.gone)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('detail-gone-back'));
    await screen.findByTestId('inbox-screen');
    expect(screen).toHavePathname('/inbox');
  });

  it('Back returns to the inbox', async () => {
    await openJob(WO.rtu12m);
    await ready();
    await fireEvent.press(screen.getByTestId('detail-back'));
    await screen.findByTestId('inbox-screen');
  });
});

describe('accept and decline from the detail (T-ACC-1, T-DEC-1)', () => {
  it('T-ACC-1 accept returns the full packet: the detail is ready without a second fetch', async () => {
    const gets: string[] = [];
    const t = await openJob(WO.ahu4m, {
      wrapFetch:
        (inner: AppFetch): AppFetch =>
        async (req) => {
          if (req.method === 'GET' && new URL(req.url).pathname.includes('/workorders/'))
            gets.push(req.url);
          return inner(req);
        },
    });
    await ready();
    expect(gets).toHaveLength(1);
    await fireEvent.press(screen.getByTestId('primary-action'));
    await waitFor(() =>
      expect(within(screen.getByTestId('action-bar')).getByText('Mark en route')).toBeOnTheScreen(),
    );
    expect(gets).toHaveLength(1); // the accept response carried the detail
    expect(screen.getByTestId('detail-state')).toHaveAccessibleName('Status: Accepted');
    expect(screen.queryByTestId('detail-sla')).toBeNull();
    expect(screen.queryByTestId('detail-decline')).toBeNull();
    expect(primaries()).toHaveLength(1);
    expect(t.mock.db.workorders.find((w) => w.wo_id === WO.ahu4m)!.state).toBe('ACCEPTED');
  });

  it('shows "Accepting…" while the request is in flight', async () => {
    const g = gate('/accept/');
    await openJob(WO.rtu12m, { wrapFetch: g.wrap });
    await ready();
    await fireEvent.press(screen.getByTestId('primary-action'));
    expect(
      await within(screen.getByTestId('action-bar')).findByText('Accepting…'),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('primary-action')).toBeDisabled();
    expect(screen.getByTestId('detail-decline')).toBeDisabled();
    await act(async () => {
      g.release();
    });
    await waitFor(() => expect(screen.queryByText('Accepting…')).toBeNull());
  });

  it('T-INBOX-5 stale offer: Accept -> 409 -> toast, and the job is no longer available', async () => {
    const t = await openJob(WO.ahu4m);
    await ready();
    t.mock.scenarios.raceOffer(WO.ahu4m, 'reassigned');
    await fireEvent.press(screen.getByTestId('primary-action'));
    expect(await screen.findByTestId('detail-toast')).toHaveAccessibleName(OFFER_UNAVAILABLE_TOAST);
    await screen.findByTestId('detail-gone');
    expect(screen.queryByTestId('action-bar')).toBeNull();
  });

  it('a failed accept keeps the offer and says so', async () => {
    const t = await openJob(WO.rtu12m);
    await ready();
    t.mock.scenarios.failNext(503, 1, { path: '/accept/' });
    await fireEvent.press(screen.getByTestId('primary-action'));
    expect(await screen.findByText(DETAIL_COPY.actionFailed)).toBeOnTheScreen();
    expect(within(screen.getByTestId('action-bar')).getByText('Accept')).toBeOnTheScreen();
    expect(t.mock.db.workorders.find((w) => w.wo_id === WO.rtu12m)!.state).toBe('PENDING');
  });

  it('T-DEC-1 Decline opens the dismissible sheet; Skip declines and returns to the inbox', async () => {
    const t = await openJob(WO.rtu12m);
    await ready();
    await fireEvent.press(screen.getByTestId('detail-decline'));
    await screen.findByTestId('decline-sheet');
    await fireEvent.press(screen.getByTestId('decline-sheet-close'));
    await waitFor(() => expect(screen.queryByTestId('decline-sheet')).toBeNull());
    expect(t.mock.db.workorders.find((w) => w.wo_id === WO.rtu12m)!.state).toBe('PENDING');

    await fireEvent.press(screen.getByTestId('detail-decline'));
    await fireEvent.press(await screen.findByTestId('decline-skip'));
    await screen.findByTestId('inbox-screen');
    expect(screen).toHavePathname('/inbox');
    expect(t.mock.db.workorders.find((w) => w.wo_id === WO.rtu12m)!.decline).toEqual({
      reason: null,
      note: null,
    });
    await waitFor(() => expect(screen.queryByTestId(`offer-${WO.rtu12m}`)).toBeNull());
  });

  it('T-DEC-1 a chosen reason is persisted', async () => {
    const t = await openJob(WO.rtu12m);
    await ready();
    await fireEvent.press(screen.getByTestId('detail-decline'));
    await fireEvent.press(await screen.findByTestId('decline-reason-wrong_skill'));
    await fireEvent.press(screen.getByTestId('decline-confirm'));
    await screen.findByTestId('inbox-screen');
    expect(t.mock.db.workorders.find((w) => w.wo_id === WO.rtu12m)!.decline).toEqual({
      reason: 'wrong_skill',
      note: null,
    });
  });
});

describe('accessibility (T-A11Y-2, T-ERGO-1)', () => {
  it('labels the countdown, pill and risk, and meets the ergonomics bar', async () => {
    await openJob(WO.rtu12m);
    await ready();
    expect(screen.getByTestId('detail-sla')).toHaveAccessibleName(
      'Time to accept: 12 minutes left',
    );
    expect(screen.getByTestId('detail-state')).toHaveAccessibleName('Status: Pending');
    expect(screen.getByLabelText('Failure risk: High risk')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Back to inbox' })).toBeOnTheScreen();
    expect(ergonomicsViolations(screen.container)).toEqual([]);
  });
});

/** The bearer token the seeded session uses (to call the mock directly). */
async function tokenOf(t: Awaited<ReturnType<typeof openJob>>) {
  return mockToken(t.mock.db.users.find((u) => u.email === 'marco@test.insmart.ai')!);
}
