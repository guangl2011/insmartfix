import { createFakeClock } from '@insmartfix/core/testing';
import { WO } from '@insmartfix/contracts/mocks';
import { OFFER_UNAVAILABLE_TOAST, INBOX_REFRESH_MS } from '@insmartfix/core';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { INBOX_COPY } from '../../app/(tabs)/inbox';
import { PRIMARY_ACTION_TESTID } from '../../src/ui';
import { ergonomicsViolations } from '../helpers/ergo';
import { appRoutes } from '../helpers/router';
import { createTestServices, type TestServiceOptions } from '../helpers/services';
import { seedSession } from '../helpers/session';

async function openInbox(opts: TestServiceOptions = {}) {
  const t = createTestServices(opts);
  seedSession(t.mock);
  await renderRouter(appRoutes(t.services), { initialUrl: '/inbox' });
  await screen.findByTestId(`offer-${WO.rtu12m}`);
  return t;
}
const stateOf = (t: ReturnType<typeof createTestServices>, id: string) =>
  t.mock.db.workorders.find((w) => w.wo_id === id)!;

describe('inbox actions (M5-T5)', () => {
  it('T-INBOX-5 stale-offer race: Accept -> 409 -> toast -> the card leaves', async () => {
    const t = await openInbox();
    t.mock.scenarios.raceOffer(WO.rtu12m, 'reassigned');
    await fireEvent.press(screen.getByTestId(`offer-${WO.rtu12m}-accept`));
    expect(await screen.findByText(OFFER_UNAVAILABLE_TOAST)).toBeOnTheScreen();
    await waitFor(() => expect(screen.queryByTestId(`offer-${WO.rtu12m}`)).toBeNull());
    expect(screen).toHavePathname('/inbox');
  });

  it('FR-4.1 Accept binds the offer, then opens the work order', async () => {
    const t = await openInbox();
    await fireEvent.press(screen.getByTestId(`offer-${WO.ahu4m}-accept`));
    await screen.findByTestId('job-screen');
    expect(screen).toHavePathname(`/jobs/${WO.ahu4m}`);
    expect(stateOf(t, WO.ahu4m).state).toBe('ACCEPTED');
  });

  it('one brand primary per view: only the soonest offer has the teal Accept', async () => {
    await openInbox();
    expect(screen.getAllByTestId(PRIMARY_ACTION_TESTID)).toHaveLength(1);
    expect(screen.getByTestId(PRIMARY_ACTION_TESTID)).toHaveAccessibleName('Accept offer');
  });

  it('T-DEC-1 Decline opens a dismissible sheet; reason is persisted', async () => {
    const t = await openInbox();
    await fireEvent.press(screen.getByTestId(`offer-${WO.ahu4m}-decline`));
    expect(await screen.findByTestId('decline-sheet')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('decline-reason-too_far'));
    await fireEvent.press(screen.getByTestId('decline-confirm'));
    await waitFor(() => expect(stateOf(t, WO.ahu4m).decline?.reason).toBe('too_far'));
    await waitFor(() => expect(screen.queryByTestId(`offer-${WO.ahu4m}`)).toBeNull());
  });

  it('T-DEC-1 the selected reason chip is neutral, checked and exposed as selected', async () => {
    await openInbox();
    await fireEvent.press(screen.getByTestId(`offer-${WO.ahu4m}-decline`));
    const chip = await screen.findByTestId('decline-reason-no_capacity');
    expect(chip).not.toBeSelected();
    await fireEvent.press(chip);
    expect(screen.getByTestId('decline-reason-no_capacity')).toBeSelected();
    expect(screen.getByText('✓ No capacity')).toBeOnTheScreen();
  });

  it('T-DEC-1 Skip declines in one tap with no reason', async () => {
    const t = await openInbox();
    await fireEvent.press(screen.getByTestId(`offer-${WO.ahu4m}-decline`));
    await fireEvent.press(await screen.findByTestId('decline-skip'));
    await waitFor(() => expect(stateOf(t, WO.ahu4m).decline).toEqual({ reason: null, note: null }));
  });

  it('T-DEC-1 the sheet dismisses without declining', async () => {
    const t = await openInbox();
    await fireEvent.press(screen.getByTestId(`offer-${WO.ahu4m}-decline`));
    await fireEvent.press(await screen.findByTestId('decline-sheet-close'));
    await waitFor(() => expect(screen.queryByTestId('decline-sheet')).toBeNull());
    expect(stateOf(t, WO.ahu4m).state).toBe('PENDING');
  });

  it('T-INBOX-4 a refresh failure keeps the last list, shows the error, and Retry recovers', async () => {
    {
      const clock = createFakeClock(Date.now());
      const t = await openInbox({ deviceClock: clock });
      t.mock.scenarios.failNext(503, 1, { path: '/me/schedule' });
      await act(async () => {
        await clock.advance(INBOX_REFRESH_MS);
      });
      expect(await screen.findByText(INBOX_COPY.loadFailed)).toBeOnTheScreen();
      expect(screen.getByTestId(`offer-${WO.rtu12m}`)).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('inbox-error-retry'));
      await waitFor(() => expect(screen.queryByText(INBOX_COPY.loadFailed)).toBeNull());
    }
  });

  it('T-INBOX-3 auto-refresh at 20 s picks up a new offer', async () => {
    {
      const clock = createFakeClock(Date.now());
      const t = await openInbox({ deviceClock: clock });
      const w = stateOf(t, WO.anaOffer);
      w.current_contractor_id = stateOf(t, WO.rtu12m).current_contractor_id;
      await act(async () => {
        await clock.advance(INBOX_REFRESH_MS);
      });
      expect(await screen.findByTestId(`offer-${WO.anaOffer}`)).toBeOnTheScreen();
    }
  });

  it('T-INBOX-3 returning to the foreground refetches', async () => {
    const t = await openInbox();
    const w = stateOf(t, WO.anaOffer);
    w.current_contractor_id = stateOf(t, WO.rtu12m).current_contractor_id;
    await act(async () => {
      t.visibility.set(false);
      t.visibility.set(true);
    });
    expect(await screen.findByTestId(`offer-${WO.anaOffer}`)).toBeOnTheScreen();
  });

  it('T-INBOX-8 offline shows the banner, dims the cards and makes them read-only', async () => {
    const t = await openInbox();
    expect(screen.queryByTestId('inbox-offline-banner')).toBeNull();
    expect(screen.getByTestId('inbox-banner-region')).toBeOnTheScreen(); // wrapper always mounted
    await act(async () => {
      t.connectivity.set(false);
    });
    expect(await screen.findByText(INBOX_COPY.offline)).toBeOnTheScreen();
    expect(screen.getByTestId(`offer-${WO.rtu12m}`)).toBeOnTheScreen(); // last list kept
    expect(screen.getByTestId(`offer-${WO.rtu12m}-accept`)).toBeDisabled();
    expect(screen.getByTestId(`offer-${WO.rtu12m}-decline`)).toBeDisabled();
    await act(async () => {
      t.connectivity.set(true);
    });
    await waitFor(() => expect(screen.queryByTestId('inbox-offline-banner')).toBeNull());
    expect(screen.getByTestId(`offer-${WO.rtu12m}-accept`)).toBeEnabled();
  });

  it('T-ERGO-1 actions and the decline sheet meet 44 pt / 16 pt', async () => {
    await openInbox();
    expect(ergonomicsViolations(screen.container)).toEqual([]);
    await fireEvent.press(screen.getByTestId(`offer-${WO.ahu4m}-decline`));
    await screen.findByTestId('decline-sheet');
    expect(ergonomicsViolations(screen.container)).toEqual([]);
  });
});
