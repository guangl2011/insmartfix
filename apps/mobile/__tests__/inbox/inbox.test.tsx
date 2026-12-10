import { createMockApi, createMockDb, WO, type MockApi } from '@insmartfix/contracts/mocks';
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { OFFER_UNAVAILABLE_TOAST } from '@insmartfix/core';
import { INBOX_COPY } from '../../app/(tabs)/inbox';
import { ergonomicsViolations, statusColorLeaks, statusColorUses } from '../helpers/ergo';
import { appRoutes } from '../helpers/router';
import { createTestServices, gate, TEST_BASE_URL } from '../helpers/services';
import { seedSession } from '../helpers/session';

const OFFER_ID = /^offer-[0-9a-f-]{36}$/;

async function openInbox(mock?: MockApi, opts: Parameters<typeof createTestServices>[0] = {}) {
  const t = createTestServices({ mock, ...opts });
  seedSession(t.mock);
  await renderRouter(appRoutes(t.services), { initialUrl: '/inbox' });
  return t;
}
const ids = () => screen.queryAllByTestId(OFFER_ID).map((n) => n.props.testID as string);

describe('inbox (M5-T4)', () => {
  it('T-INBOX-1 offers are soonest deadline first; active is most recently advanced first', async () => {
    await openInbox();
    await screen.findByTestId(`offer-${WO.rtu12m}`);
    // Seed: 45 s, 4 min, 12 min (the past-deadline offer is server-expired, so it is gone); then active (arrived advanced after accepted).
    expect(ids()).toEqual(
      [WO.rtu45s, WO.ahu4m, WO.rtu12m, WO.arrived, WO.accepted].map((w) => `offer-${w}`),
    );
    expect(screen.getByText('Offers (3)')).toBeOnTheScreen();
    expect(screen.getByText('Active jobs (2)')).toBeOnTheScreen();
  });

  it('T-INBOX-2 OfferCard anatomy; status color only on the risk line', async () => {
    await openInbox();
    const card = await screen.findByTestId(`offer-${WO.rtu12m}`);
    expect(card).toBeOnTheScreen();
    expect(screen.getAllByText(/RTU-04.*Midtown Tower, Roof/).length).toBeGreaterThan(0);
    expect(within(card).getByText('Not cooling; tenants on 32 report 81°F')).toBeOnTheScreen();
    expect(within(card).getByText(/Likely: Compressor contactor.*91% match/)).toBeOnTheScreen();
    expect(screen.getByTestId(`offer-${WO.rtu12m}-sla`)).toHaveTextContent(/12m left/);
    // Risk line: labeled, never color alone.
    expect(screen.getAllByLabelText('Failure risk: High risk').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('Health score 44 of 100, High').length).toBeGreaterThan(0);
    expect(statusColorLeaks(screen.container)).toEqual([]);
    expect(statusColorUses(screen.container).length).toBeGreaterThan(0);
    // An asset without a prediction has no risk line.
    expect(screen.queryByTestId(`offer-${WO.ahu4m}-risk`)).toBeNull();
  });

  it('T-INBOX-2 active cards drop the countdown and show the lifecycle pill', async () => {
    await openInbox();
    await screen.findByTestId(`offer-${WO.arrived}`);
    expect(screen.queryByTestId(`offer-${WO.arrived}-sla`)).toBeNull();
    expect(screen.getByTestId(`offer-${WO.arrived}-stage`)).toHaveTextContent('Arrived');
    expect(screen.getByTestId(`offer-${WO.accepted}-stage`)).toHaveTextContent('Accepted');
  });

  it('T-INBOX-2 opening a card goes to the work order', async () => {
    await openInbox();
    await screen.findByTestId(`offer-${WO.rtu12m}`);
    await fireEvent.press(screen.getByTestId(`offer-${WO.rtu12m}-open`));
    await screen.findByTestId('job-screen');
    expect(screen).toHavePathname(`/jobs/${WO.rtu12m}`);
  });

  it('T-INBOX-6 empty offers show the calm copy and an empty active group collapses', async () => {
    const mock = createMockApi({ baseUrl: TEST_BASE_URL });
    mock.db.workorders.length = 0;
    await openInbox(mock);
    expect(await screen.findByText(INBOX_COPY.emptyOffers)).toBeOnTheScreen();
    expect(screen.queryByText(/Active jobs/)).toBeNull();
    expect(screen.queryByTestId('inbox-active')).toBeNull();
  });

  it('T-INBOX-6 offers present but nothing active collapses only the active group', async () => {
    const mock = createMockApi({ baseUrl: TEST_BASE_URL });
    mock.db.workorders = mock.db.workorders.filter((w) => w.state === 'PENDING');
    await openInbox(mock);
    await screen.findByTestId(`offer-${WO.rtu12m}`);
    expect(screen.queryByTestId('inbox-active')).toBeNull();
    expect(screen.queryByTestId('inbox-empty-offers')).toBeNull();
  });

  it('T-INBOX-7 shows skeleton cards while loading, never a spinner', async () => {
    const g = gate('/me/schedule');
    await openInbox(undefined, { wrapFetch: g.wrap });
    expect(await screen.findByTestId('inbox-skeleton')).toBeOnTheScreen();
    expect(screen.getByLabelText('Loading your jobs')).toBeOnTheScreen(); // one grouped node
    expect(screen.getAllByTestId(/^inbox-skeleton-card-/)).toHaveLength(3);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByTestId(OFFER_ID)).toBeNull();
    g.release();
    await screen.findByTestId(`offer-${WO.rtu12m}`);
    expect(screen.queryByTestId('inbox-skeleton')).toBeNull();
  });

  it('T-INBOX-4 first-load failure shows the error with Retry (last list kept is M5-T5)', async () => {
    const t = createTestServices();
    seedSession(t.mock);
    t.mock.scenarios.failNext(503, 1, { path: '/me/schedule' });
    await renderRouter(appRoutes(t.services), { initialUrl: '/inbox' });
    expect(await screen.findByText(INBOX_COPY.loadFailed)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('inbox-error-retry'));
    await screen.findByTestId(`offer-${WO.rtu12m}`);
  });

  it('T-A11Y-2 the countdown, pills and risk carry accessibility labels', async () => {
    await openInbox();
    await screen.findByTestId(`offer-${WO.rtu12m}`);
    expect(screen.getByTestId(`offer-${WO.rtu12m}-sla`)).toHaveAccessibleName(
      'Time to accept: 12 minutes left',
    );
    expect(screen.getByTestId(`offer-${WO.rtu45s}-sla`).props.accessibilityLabel).toMatch(
      /^Time to accept: \d+ seconds? left$/,
    );
    expect(screen.getByTestId(`offer-${WO.arrived}-stage`)).toHaveAccessibleName('Status: Arrived');
    expect(screen.getByTestId(`offer-${WO.rtu12m}-sla`).props.accessibilityLiveRegion).toBe(
      'polite',
    );
  });

  it('T-ERGO-1 inbox text is >= 16 pt and targets >= 44 pt', async () => {
    await openInbox();
    await screen.findByTestId(`offer-${WO.rtu12m}`);
    expect(ergonomicsViolations(screen.container)).toEqual([]);
  });

  it.each([-5, 5])('T-SLA-2 a device clock off by %i min still shows server time', async (skew) => {
    // The server is `skew` minutes ahead of / behind the device.
    const db = createMockDb({ now: () => Date.now() + skew * 60_000 });
    const mock = createMockApi({ baseUrl: TEST_BASE_URL, db });
    await openInbox(mock);
    await screen.findByTestId(`offer-${WO.rtu12m}`);
    expect(screen.getByTestId(`offer-${WO.rtu12m}-sla`)).toHaveTextContent(/12m left/);
    expect(screen.getByTestId(`offer-${WO.ahu4m}-sla`)).toHaveTextContent(/4m left/);
  });

  it('FR-2.5 returning to the inbox tab refetches the list', async () => {
    const t = await openInbox();
    await screen.findByTestId(`offer-${WO.rtu12m}`);
    t.mock.db.workorders = t.mock.db.workorders.filter((w) => w.wo_id !== WO.rtu12m);
    await fireEvent.press(screen.getByRole('tab', { name: 'Account' }));
    await screen.findByTestId('account-screen');
    await fireEvent.press(screen.getByRole('tab', { name: 'Inbox' }));
    await waitFor(() => expect(screen.queryByTestId(`offer-${WO.rtu12m}`)).toBeNull());
    expect(OFFER_UNAVAILABLE_TOAST).toBeTruthy();
  });
});
