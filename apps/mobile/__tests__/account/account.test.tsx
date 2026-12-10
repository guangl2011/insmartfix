import { queueKey } from '@insmartfix/core';
import { createDraftStore } from '@insmartfix/core';
import * as SecureStore from 'expo-secure-store';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { ACCOUNT_COPY } from '../../app/(tabs)/account';
import { SESSION_KEY } from '../../src/auth';
import { ergonomicsViolations } from '../helpers/ergo';
import { appRoutes } from '../helpers/router';
import { createTestServices } from '../helpers/services';
import { keychain, seedSession } from '../helpers/session';

async function openAccount() {
  const t = createTestServices();
  const u = seedSession(t.mock);
  await renderRouter(appRoutes(t.services), { initialUrl: '/account' });
  await screen.findByTestId('account-screen');
  return { t, u };
}

async function seedDevice(t: ReturnType<typeof createTestServices>, userId: string) {
  const drafts = createDraftStore(t.storage, { debounceMs: 0 });
  drafts.save(userId, 'wo-1', { notes: 'half written' } as never);
  await drafts.flush();
  await drafts.dispose();
  await t.storage.set(queueKey(userId), '{"v":1,"items":[],"uploaded":{}}');
  await t.storage.set(`${queueKey(userId)}:corrupt:1`, 'x');
  await t.storage.set('draft:someone-else:wo-9', '{}');
}

describe('account (M5-T10)', () => {
  it('T-ACCT-1 shows name, company and the contractor badge, from the cached identity (offline)', async () => {
    const t = createTestServices();
    const u = seedSession(t.mock);
    t.connectivity.set(false);
    await renderRouter(appRoutes(t.services), { initialUrl: '/account' });
    await screen.findByTestId('account-screen');
    expect(screen.getByTestId('account-name')).toHaveTextContent(u.name);
    expect(screen.getByText(u.company!)).toBeOnTheScreen();
    expect(screen.getByTestId('account-badge')).toHaveAccessibleName(/^Status: Contractor /);
    expect(screen.getByTestId('account-support')).toBeOnTheScreen();
  });

  it('T-ACCT-1 sign out warns about unsent drafts, then clears session, drafts and queue', async () => {
    const { t, u } = await openAccount();
    await seedDevice(t, u.user_id);
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    expect(await screen.findByTestId('signout-unsent')).toHaveTextContent(ACCOUNT_COPY.unsent(1));
    await fireEvent.press(screen.getByTestId('signout-confirm'));
    await screen.findByTestId('login-screen');
    expect(keychain.has(SESSION_KEY)).toBe(false);
    expect(await t.storage.keys(`draft:${encodeURIComponent(u.user_id)}:`)).toEqual([]);
    expect(await t.storage.keys(queueKey(u.user_id))).toEqual([]);
    expect(await t.storage.get('draft:someone-else:wo-9')).toBe('{}'); // other users untouched
  });

  it('T-ACCT-1 Cancel keeps the session', async () => {
    const { u } = await openAccount();
    expect(u).toBeTruthy();
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await fireEvent.press(await screen.findByTestId('signout-cancel'));
    await waitFor(() => expect(screen.queryByTestId('signout-sheet')).toBeNull());
    expect(keychain.has(SESSION_KEY)).toBe(true);
    expect(screen).toHavePathname('/account');
  });

  it('T-AUTH-13 sign out revokes the token on the server (token_version bumped)', async () => {
    const { u } = await openAccount();
    const before = u.token_version;
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await fireEvent.press(await screen.findByTestId('signout-confirm'));
    await screen.findByTestId('login-screen');
    expect(u.token_version).toBe(before + 1);
  });

  it('T-AUTH-13 offline: logout is best effort, the user still signs out locally', async () => {
    const { t } = await openAccount();
    t.mock.scenarios.networkErrorNext(1, { path: '/auth/logout' });
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await fireEvent.press(await screen.findByTestId('signout-confirm'));
    await screen.findByTestId('login-screen');
    expect(keychain.has(SESSION_KEY)).toBe(false);
  });

  it('T-AUTH-13 logout is called even when the local keychain clear fails, and data is still wiped', async () => {
    const { t, u } = await openAccount();
    await seedDevice(t, u.user_id);
    const before = u.token_version;
    (SecureStore.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error('keychain'));
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await fireEvent.press(await screen.findByTestId('signout-confirm'));
    await screen.findByTestId('login-screen');
    expect(u.token_version).toBe(before + 1);
    expect(await t.storage.keys(queueKey(u.user_id))).toEqual([]);
    expect(keychain.get('ifx.session.pending-clear')).toBe('1');
  });

  it('T-ERGO-1 account and the sign-out sheet meet 44 pt / 16 pt', async () => {
    await openAccount();
    expect(ergonomicsViolations(screen.container)).toEqual([]);
    await act(async () => {
      await fireEvent.press(screen.getByTestId('account-sign-out'));
    });
    await screen.findByTestId('signout-sheet');
    expect(ergonomicsViolations(screen.container)).toEqual([]);
  });
});
