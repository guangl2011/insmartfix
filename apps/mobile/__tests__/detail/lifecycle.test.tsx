/** M5-T7: lifecycle tracker, confirm, 10 s Undo, server-derived stage. T-LIFE-1, T-LIFE-2, T-LIFE-4. */
import { uid, WO } from '@insmartfix/contracts/mocks';
import { createFakeClock } from '@insmartfix/core/testing';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { AccessibilityInfo } from 'react-native';
import { DETAIL_COPY } from '../../app/jobs/[id]';
import { UNDO_MS } from '../../src/detail/UndoBar';
import { ergonomicsViolations } from '../helpers/ergo';
import { appRoutes } from '../helpers/router';
import { createTestServices, type TestServiceOptions } from '../helpers/services';
import { seedSession } from '../helpers/session';

async function openJob(woId: string, opts: TestServiceOptions = {}) {
  const t = createTestServices(opts);
  seedSession(t.mock);
  await renderRouter(appRoutes(t.services), { initialUrl: `/jobs/${woId}` });
  await screen.findByTestId('detail-header');
  return t;
}
const wo = (t: ReturnType<typeof createTestServices>, id: string) =>
  t.mock.db.workorders.find((w) => w.wo_id === id)!;
const primary = () => screen.getByTestId('primary-action');

describe('lifecycle (M5-T7)', () => {
  it('T-LIFE-1 En route then Arrived, each behind a confirm, each appends an event', async () => {
    const t = await openJob(WO.accepted);
    expect(wo(t, WO.accepted).events).toHaveLength(0);
    expect(screen.getByTestId('lifecycle-tracker')).toHaveAccessibleName(
      /Accepted, not yet en route/,
    );

    await fireEvent.press(primary()); // opens the confirm; nothing is written yet
    expect(await screen.findByText('Mark en route?')).toBeOnTheScreen();
    expect(wo(t, WO.accepted).events).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('lifecycle-confirm-button'));
    await waitFor(() => expect(wo(t, WO.accepted).events).toHaveLength(1));
    expect(wo(t, WO.accepted).events[0]).toMatchObject({ type: 'ADVANCE', stage: 'EN_ROUTE' });
    await waitFor(() =>
      expect(screen.getByTestId('lifecycle-tracker')).toHaveAccessibleName(/Step 1 of 3: En route/),
    );
    expect(screen.getByTestId('detail-state')).toHaveAccessibleName('Status: En route');
    expect(primary()).toHaveAccessibleName('Mark arrived');

    await fireEvent.press(primary());
    await fireEvent.press(await screen.findByTestId('lifecycle-confirm-button'));
    await waitFor(() => expect(wo(t, WO.accepted).events).toHaveLength(2));
    expect(wo(t, WO.accepted).events[1]).toMatchObject({ type: 'ADVANCE', stage: 'ARRIVED' });
    await waitFor(() => expect(primary()).toHaveAccessibleName('Start completion'));
    expect(screen.getAllByTestId('primary-action')).toHaveLength(1);
  });

  it('T-LIFE-1 Cancel on the confirm writes nothing', async () => {
    const t = await openJob(WO.accepted);
    await fireEvent.press(primary());
    await fireEvent.press(await screen.findByTestId('lifecycle-cancel'));
    await waitFor(() => expect(screen.queryByTestId('lifecycle-confirm')).toBeNull());
    expect(wo(t, WO.accepted).events).toHaveLength(0);
  });

  it('T-LIFE-2 Undo within 10 s appends a CORRECTION, reverts the stage, keeps history', async () => {
    const t = await openJob(WO.accepted);
    await fireEvent.press(primary());
    await fireEvent.press(await screen.findByTestId('lifecycle-confirm-button'));
    await screen.findByTestId('undo-bar');
    const advanceId = wo(t, WO.accepted).events[0]!.event_id;

    await fireEvent.press(screen.getByTestId('undo-button'));
    await waitFor(() => expect(wo(t, WO.accepted).events).toHaveLength(2));
    const [first, correction] = wo(t, WO.accepted).events;
    expect(first).toMatchObject({ type: 'ADVANCE', stage: 'EN_ROUTE' }); // history intact
    expect(correction).toMatchObject({ type: 'CORRECTION', corrects_event_id: advanceId });
    await waitFor(() => expect(screen.queryByTestId('undo-bar')).toBeNull());
    await waitFor(() => expect(primary()).toHaveAccessibleName('Mark en route'));
    expect(screen.getByTestId('lifecycle-tracker')).toHaveAccessibleName(
      /Accepted, not yet en route/,
    );
  });

  it('T-LIFE-2 the Undo bar is announced exactly once (iOS has no live region)', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    announce.mockClear(); // RN's jest setup shares one mock across tests
    await openJob(WO.accepted);
    await fireEvent.press(primary());
    await fireEvent.press(await screen.findByTestId('lifecycle-confirm-button'));
    await screen.findByTestId('undo-bar');
    const mine = announce.mock.calls.filter(([m]) => /Marked en route.*Undo/.test(m));
    expect(mine).toHaveLength(1);
    announce.mockRestore();
  });

  it('T-LIFE-2 the Undo affordance disappears after 10 s', async () => {
    const clock = createFakeClock(Date.now());
    await openJob(WO.accepted, { deviceClock: clock });
    await fireEvent.press(primary());
    await fireEvent.press(await screen.findByTestId('lifecycle-confirm-button'));
    await screen.findByTestId('undo-bar');
    await act(async () => {
      await clock.advance(UNDO_MS - 1);
    });
    expect(screen.getByTestId('undo-bar')).toBeOnTheScreen();
    await act(async () => {
      await clock.advance(2);
    });
    await waitFor(() => expect(screen.queryByTestId('undo-bar')).toBeNull());
  });

  it('T-LIFE-2 a failed Undo keeps the bar so it can be retried within the window', async () => {
    const t = await openJob(WO.accepted);
    await fireEvent.press(primary());
    await fireEvent.press(await screen.findByTestId('lifecycle-confirm-button'));
    await screen.findByTestId('undo-bar');
    t.mock.scenarios.failNext(503, 1, { path: '/transition' });
    await fireEvent.press(screen.getByTestId('undo-button'));
    expect(await screen.findByText(DETAIL_COPY.actionFailed)).toBeOnTheScreen();
    expect(screen.getByTestId('undo-bar')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('undo-button'));
    await waitFor(() => expect(wo(t, WO.accepted).events).toHaveLength(2));
    await waitFor(() => expect(screen.queryByTestId('undo-bar')).toBeNull());
  });

  it('the tracker names the step and shows Complete once the job is completed', async () => {
    const t = createTestServices();
    seedSession(t.mock);
    wo(t, WO.arrived).state = 'COMPLETED';
    await renderRouter(appRoutes(t.services), { initialUrl: `/jobs/${WO.arrived}` });
    await screen.findByTestId('detail-header');
    expect(screen.getByTestId('lifecycle-tracker')).toHaveAccessibleName(
      /Step 3 of 3: Complete\. Steps: En route, Arrived, Complete/,
    );
    expect(screen.getByText('✓ Complete')).toBeOnTheScreen();
  });

  it('the current step is marked by a glyph, not a chip or color', async () => {
    await openJob(WO.arrived);
    expect(screen.getByText('● Arrived')).toBeOnTheScreen();
    expect(screen.getByText('✓ En route')).toBeOnTheScreen();
  });

  it('T-LIFE-4 a stage advanced on another device shows after a refresh', async () => {
    const t = await openJob(WO.accepted);
    expect(screen.getByTestId('lifecycle-tracker')).toHaveAccessibleName(
      /Accepted, not yet en route/,
    );
    const w = wo(t, WO.accepted);
    w.events.push({
      event_id: uid(0x7000),
      type: 'ADVANCE',
      stage: 'EN_ROUTE',
      corrects_event_id: null,
      actor_user_id: uid(0x300),
      at: new Date().toISOString(),
    });
    w.state = 'IN_PROGRESS';
    await act(async () => {
      t.visibility.set(false);
      t.visibility.set(true);
    });
    await waitFor(() =>
      expect(screen.getByTestId('lifecycle-tracker')).toHaveAccessibleName(/Step 1 of 3: En route/),
    );
    expect(primary()).toHaveAccessibleName('Mark arrived');
  });

  it('a stale advance (server moved on) shows the conflict toast and the latest stage', async () => {
    const t = await openJob(WO.accepted);
    const w = wo(t, WO.accepted);
    w.events.push({
      event_id: uid(0x7001),
      type: 'ADVANCE',
      stage: 'EN_ROUTE',
      corrects_event_id: null,
      actor_user_id: uid(0x300),
      at: new Date().toISOString(),
    });
    w.state = 'IN_PROGRESS';
    await fireEvent.press(primary()); // this screen still thinks "accepted"
    await fireEvent.press(await screen.findByTestId('lifecycle-confirm-button'));
    expect(await screen.findByText(DETAIL_COPY.conflict)).toBeOnTheScreen();
    await waitFor(() => expect(primary()).toHaveAccessibleName('Mark arrived'));
    expect(w.events).toHaveLength(1);
  });

  it('offline: the confirm explains it must reconnect and writes nothing', async () => {
    const t = await openJob(WO.accepted);
    await fireEvent.press(primary());
    await screen.findByTestId('lifecycle-confirm-button');
    await act(async () => {
      t.connectivity.set(false);
    });
    await fireEvent.press(screen.getByTestId('lifecycle-confirm-button'));
    expect(await screen.findByText(DETAIL_COPY.offlineLifecycle)).toBeOnTheScreen();
    expect(wo(t, WO.accepted).events).toHaveLength(0);
  });

  it('T-ERGO-1 tracker, confirm and Undo meet 44 pt / 16 pt', async () => {
    await openJob(WO.accepted);
    expect(ergonomicsViolations(screen.container)).toEqual([]);
    await fireEvent.press(primary());
    await screen.findByTestId('lifecycle-confirm');
    expect(ergonomicsViolations(screen.container)).toEqual([]);
    await fireEvent.press(screen.getByTestId('lifecycle-confirm-button'));
    await screen.findByTestId('undo-bar');
    expect(ergonomicsViolations(screen.container)).toEqual([]);
  });
});
