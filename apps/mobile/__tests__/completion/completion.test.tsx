/** M5-T8: completion form + draft. T-COMP-1, T-COMP-2, T-COMP-3 (FR-7.1, FR-7.2, FR-7.4 client). */
import { mockToken, WO } from '@insmartfix/contracts/mocks';
import { detailCachePrefix } from '../../src/detail/useWorkOrder';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { COMPLETE_COPY } from '../../app/jobs/[id]/complete';
import { ergonomicsViolations } from '../helpers/ergo';
import { appRoutes } from '../helpers/router';
import { createTestServices, TEST_BASE_URL, type TestServices } from '../helpers/services';
import { seedSession } from '../helpers/session';

async function openForm(t: TestServices = createTestServices(), woId: string = WO.arrived) {
  seedSession(t.mock);
  await renderRouter(appRoutes(t.services), { initialUrl: `/jobs/${woId}/complete` });
  await screen.findByTestId('completion-form');
  return t;
}
const type = (id: string, text: string) => fireEvent.changeText(screen.getByTestId(id), text);
const draftKeys = (t: TestServices) => t.storage.keys('draft:');
const storedDraft = async (t: TestServices) => {
  const [k] = await draftKeys(t);
  return k
    ? (JSON.parse((await t.storage.get(k))!) as { data: Record<string, unknown> }).data
    : null;
};

jest.setTimeout(20000);

describe('completion form (M5-T8)', () => {
  it('T-COMP-1 an empty submit names every required field', async () => {
    await openForm();
    await fireEvent.press(screen.getByTestId('primary-action'));
    expect(await screen.findByTestId('failure_code-error')).toBeOnTheScreen();
    expect(screen.getByTestId('actual_fault_matched-error')).toBeOnTheScreen();
    expect(screen.getByTestId('labor_hours-error')).toBeOnTheScreen();
    expect(await screen.findByText(COMPLETE_COPY.invalid)).toBeOnTheScreen();
  });

  it.each([
    ['0', /more than 0/],
    ['25', /at most 24/],
    ['1.3', /quarter hours/],
  ])('T-COMP-1 labor %s is rejected with the shared copy', async (hours, copy) => {
    await openForm();
    await type('labor-hours', hours);
    await fireEvent.press(screen.getByTestId('primary-action'));
    expect(await screen.findByTestId('labor_hours-error')).toHaveTextContent(copy);
  });

  it('T-COMP-1 a valid form passes validation (no error shown)', async () => {
    await openForm();
    await fireEvent.press(await screen.findByTestId('failure-code-COMP-CONTACTOR'));
    await fireEvent.press(screen.getByTestId('matched-yes'));
    await type('labor-hours', '1.5');
    await type('technician', 'Marco');
    await fireEvent.press(screen.getByTestId('primary-action'));
    await screen.findByText(COMPLETE_COPY.saved);
    expect(screen.queryByTestId('labor_hours-error')).toBeNull();
    expect(screen.queryByTestId('failure_code-error')).toBeNull();
  });

  it('T-COMP-1 part rows validate description and quantity', async () => {
    await openForm();
    await fireEvent.press(screen.getByTestId('add-part'));
    await type('part-0-qty', '0');
    await fireEvent.press(screen.getByTestId('primary-action'));
    expect(await screen.findByTestId('parts_used.0.description-error')).toBeOnTheScreen();
    expect(screen.getByTestId('parts_used.0.qty-error')).toBeOnTheScreen();
  });

  it('T-COMP-2 the predicted code is offered first as "Confirm: ..."', async () => {
    await openForm();
    const first = await screen.findByTestId('failure-code-COMP-CONTACTOR');
    expect(first).toHaveTextContent(/Confirm: /);
    const options = screen.getAllByTestId(/^failure-code-[A-Z]/);
    expect(options[0]).toBe(first);
  });

  it("T-COMP-2 overriding saves the contractor's code, never the prediction", async () => {
    const t = await openForm();
    await screen.findByTestId('failure-code-COMP-CONTACTOR');
    const other = screen
      .getAllByTestId(/^failure-code-[A-Z]/)
      .map((n) => (n.props.testID as string).replace('failure-code-', ''))
      .find((c) => c !== 'COMP-CONTACTOR')!;
    await fireEvent.press(screen.getByTestId(`failure-code-${other}`));
    await act(async () => {
      t.visibility.set(false); // flush
    });
    await waitFor(async () => expect((await storedDraft(t))?.failure_code).toBe(other));
  });

  it('T-COMP-3 the draft survives background + kill', async () => {
    const t = await openForm();
    await fireEvent.press(await screen.findByTestId('failure-code-COMP-CONTACTOR'));
    await fireEvent.press(screen.getByTestId('matched-no'));
    await type('labor-hours', '2.25');
    await type('notes', 'Replaced contactor');
    await fireEvent.press(screen.getByTestId('add-part'));
    await type('part-0-description', 'Contactor 3P 40A');
    await act(async () => {
      t.visibility.set(false); // AppState background flushes the debounced autosave
    });
    await waitFor(async () => expect((await storedDraft(t))?.notes).toBe('Replaced contactor'));

    // "Kill": a brand-new app instance over the same storage (and server).
    await screen.unmount();
    const t2 = createTestServices({ mock: t.mock, storage: t.storage });
    await renderRouter(appRoutes(t2.services), { initialUrl: `/jobs/${WO.arrived}/complete` });
    await screen.findByTestId('completion-form');
    await waitFor(() => expect(screen.getByTestId('labor-hours').props.value).toBe('2.25'));
    expect(screen.getByTestId('notes').props.value).toBe('Replaced contactor');
    expect(screen.getByTestId('part-0-description').props.value).toBe('Contactor 3P 40A');
    expect(screen.getByTestId('failure-code-selected')).toBeOnTheScreen();
    expect(screen.getByTestId('matched-no')).toBeSelected();
  });

  it('T-COMP-3 leaving the screen keeps the draft', async () => {
    const t = await openForm();
    await type('notes', 'half written');
    await screen.unmount(); // the screen closes before the 300 ms debounce fires
    await waitFor(async () => expect((await storedDraft(t))?.notes).toBe('half written'));
  });

  it('offline: the cached codes and work order still fill the form', async () => {
    const t = createTestServices();
    const u = seedSession(t.mock);
    // What a previous online visit leaves behind.
    const rtu = t.mock.db.failureCodes.filter((c) => c.subtype === 'RTU');
    await t.storage.set('failure-codes:RTU', JSON.stringify(rtu));
    const res = await t.services.fetch(
      new Request(`${TEST_BASE_URL}/v1/workorders/${WO.arrived}`, {
        headers: { Authorization: `Bearer ${mockToken(u)}` },
      }),
    );
    const detail: unknown = await res.json();
    await t.storage.set(
      `${detailCachePrefix(u.user_id)}${encodeURIComponent(WO.arrived)}`,
      JSON.stringify({ detail }),
    );
    t.connectivity.set(false);
    await renderRouter(appRoutes(t.services), { initialUrl: `/jobs/${WO.arrived}/complete` });
    expect(await screen.findByTestId('failure-code-COMP-CONTACTOR')).toBeOnTheScreen();
    expect(screen.getByText(/You're offline/)).toBeOnTheScreen();
    await type('notes', 'typed offline');
    expect(screen.getByTestId('notes').props.value).toBe('typed offline');
  });

  it('T-ERGO-1 the form meets 44 pt / 16 pt', async () => {
    await openForm();
    await screen.findByTestId('failure-code-COMP-CONTACTOR');
    await fireEvent.press(screen.getByTestId('add-part'));
    expect(ergonomicsViolations(screen.container)).toEqual([]);
  });

  it('one brand primary: Submit', async () => {
    await openForm();
    expect(screen.getAllByTestId('primary-action')).toHaveLength(1);
  });
});
