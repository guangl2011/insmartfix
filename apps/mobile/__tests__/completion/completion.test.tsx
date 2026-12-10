/** M5-T8: completion form + draft. T-COMP-1, T-COMP-2, T-COMP-3 (FR-7.1, FR-7.2, FR-7.4 client). */
import { mockToken, WO } from '@insmartfix/contracts/mocks';
import { detailCachePrefix } from '../../src/detail/useWorkOrder';
import { createMemoryStorage } from '@insmartfix/core/testing';
import { wipeUserData } from '../../src/account/signOut';
import { queueKey } from '@insmartfix/core';
import { colors } from '@insmartfix/tokens';
import { emptyCompletionDraft } from '@insmartfix/core';
import { StyleSheet } from 'react-native';
import { getDraftStore } from '../../src/completion/useCompletionDraft';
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
  it('T-COMP-1 (client) Save draft never validates: a half-filled form just confirms the save', async () => {
    const t = await openForm();
    await type('notes', 'only notes so far');
    await fireEvent.press(screen.getByTestId('primary-action'));
    await waitFor(() =>
      expect(screen.getByTestId('complete-toast')).toHaveTextContent(COMPLETE_COPY.saved),
    );
    expect(screen.queryByTestId('failure_code-error')).toBeNull();
    expect(screen.queryByTestId('labor_hours-error')).toBeNull();
    expect((await storedDraft(t))?.notes).toBe('only notes so far'); // flushed by the tap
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

  it('T-AUTH-13 sign-out wipe: a failing cached-job delete never skips the offline queue', async () => {
    const storage = createMemoryStorage();
    await storage.set(queueKey('u1'), 'queued completion notes');
    await storage.set(`${detailCachePrefix('u1')}wo1`, '{}');
    const del = storage.delete.bind(storage);
    storage.delete = async (k) => {
      if (k.startsWith(detailCachePrefix('u1'))) throw new Error('disk');
      return del(k);
    };
    await expect(wipeUserData(storage, 'u1')).rejects.toThrow('disk');
    expect(await storage.get(queueKey('u1'))).toBeNull(); // the queue was still cleared
  });

  it('one brand primary: Save draft', async () => {
    await openForm();
    expect(screen.getAllByTestId('primary-action')).toHaveLength(1);
  });

  it('the selected failure code is neutral text: no brand-tone text anywhere on the form', async () => {
    await openForm();
    await fireEvent.press(await screen.findByTestId('failure-code-COMP-CONTACTOR'));
    expect(screen.getByTestId('failure-code-selected')).toHaveTextContent(/^Selected: ✓ /);
    const brand = colors('light').brandText.toUpperCase();
    const teal = screen.container
      .queryAll((n) => n.type === 'Text')
      .filter((n) => {
        const st = StyleSheet.flatten(n.props.style) as { color?: string } | undefined;
        return st?.color?.toUpperCase() === brand;
      });
    expect(teal).toHaveLength(0);
  });

  it('Save draft is labelled as a draft and the screen says where it is kept', async () => {
    await openForm();
    expect(screen.getByTestId('primary-action')).toHaveAccessibleName('Save draft');
    expect(screen.getByTestId('draft-saved-line')).toHaveTextContent(COMPLETE_COPY.saved);
    expect(screen.getByTestId('labor-hint')).toHaveTextContent('In quarter hours (0.25)');
  });

  it('a restored draft says so once', async () => {
    const t = await openForm();
    await type('notes', 'earlier');
    await act(async () => {
      t.visibility.set(false);
    });
    await screen.unmount();
    const t2 = createTestServices({ mock: t.mock, storage: t.storage });
    await renderRouter(appRoutes(t2.services), { initialUrl: `/jobs/${WO.arrived}/complete` });
    expect(await screen.findByText(COMPLETE_COPY.restored)).toBeOnTheScreen();
  });

  it('T-COMP-2 codes reload when the connection returns and the offline notice goes away', async () => {
    const t = createTestServices();
    const u = seedSession(t.mock);
    const res = await t.services.fetch(
      new Request(`${TEST_BASE_URL}/v1/workorders/${WO.arrived}`, {
        headers: { Authorization: `Bearer ${mockToken(u)}` },
      }),
    );
    await t.storage.set(
      `${detailCachePrefix(u.user_id)}${encodeURIComponent(WO.arrived)}`,
      JSON.stringify({ detail: await res.json() }),
    );
    t.connectivity.set(false); // opened offline with nothing cached
    await renderRouter(appRoutes(t.services), { initialUrl: `/jobs/${WO.arrived}/complete` });
    expect(await screen.findByTestId('failure-code-empty')).toHaveTextContent(
      /Codes need a connection/,
    );
    await act(async () => {
      t.connectivity.set(true);
    });
    expect(await screen.findByTestId('failure-code-COMP-CONTACTOR')).toBeOnTheScreen();
    expect(screen.queryByText(/Codes need a connection/)).toBeNull();
  });

  it('a job the contractor no longer holds says so, with a way back and no Retry', async () => {
    const t = createTestServices();
    seedSession(t.mock);
    await renderRouter(appRoutes(t.services), {
      initialUrl: `/jobs/${WO.anaOffer}/complete`, // Ana's offer: not Marco's
    });
    expect(await screen.findByText('This job is no longer available.')).toBeOnTheScreen();
    expect(screen.getByTestId('complete-gone-back')).toBeOnTheScreen();
    expect(screen.queryByTestId('complete-error-retry')).toBeNull();
  });

  it('quantity can be cleared without snapping back to 0', async () => {
    await openForm();
    await fireEvent.press(screen.getByTestId('add-part'));
    expect(screen.getByTestId('part-0-qty').props.value).toBe('1');
    await type('part-0-qty', '');
    expect(screen.getByTestId('part-0-qty').props.value).toBe('');
  });

  it('offline with an empty code cache: says so and lets the contractor type the code', async () => {
    const t = createTestServices();
    const u = seedSession(t.mock);
    const res = await t.services.fetch(
      new Request(`${TEST_BASE_URL}/v1/workorders/${WO.arrived}`, {
        headers: { Authorization: `Bearer ${mockToken(u)}` },
      }),
    );
    await t.storage.set(
      `${detailCachePrefix(u.user_id)}${encodeURIComponent(WO.arrived)}`,
      JSON.stringify({ detail: await res.json() }),
    );
    t.connectivity.set(false);
    await renderRouter(appRoutes(t.services), { initialUrl: `/jobs/${WO.arrived}/complete` });
    expect(await screen.findByTestId('failure-code-empty')).toHaveTextContent(
      'Codes need a connection once. Type the code you found.',
    );
    await type('failure-code-search', 'COMP-CONTACTOR');
    await fireEvent.press(await screen.findByTestId('failure-code-typed'));
    expect(screen.getByTestId('failure-code-selected')).toHaveTextContent(/COMP-CONTACTOR/);
  });

  it('sign-out during a pending autosave leaves no draft behind (security)', async () => {
    const t = createTestServices();
    const u = seedSession(t.mock);
    // A save is pending in the live process-wide store (300 ms debounce) when sign-out starts.
    getDraftStore(t.services).save(u.user_id, 'wo-live', { ...emptyCompletionDraft(), notes: 'x' });
    await renderRouter(appRoutes(t.services), { initialUrl: '/account' });
    await screen.findByTestId('account-screen');
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await fireEvent.press(await screen.findByTestId('signout-confirm'));
    await screen.findByTestId('login-screen');
    // What the form's unmount flush (or the debounce timer) would do: nothing is left to write.
    await getDraftStore(t.services).flush();
    expect(await t.storage.keys('draft:')).toEqual([]);
  });
});
