import { createOfflineQueue, queueKey } from '@insmartfix/core';
import { createDraftStore } from '@insmartfix/core';
import { WO } from '@insmartfix/contracts/mocks';
import * as SecureStore from 'expo-secure-store';
import { Linking } from 'react-native';
import { createMemoryStorage } from '@insmartfix/core/testing';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { signOut, wipeUserData } from '../../src/account/signOut';
import { ACCOUNT_COPY } from '../../app/(tabs)/account';
import { SESSION_KEY } from '../../src/auth';
import { ergonomicsViolations } from '../helpers/ergo';
import { appRoutes } from '../helpers/router';
import { LOGIN_COPY } from '../../app/login';
import { createTestServices } from '../helpers/services';
import { keychain, seedSession } from '../helpers/session';

async function openAccount(opts: Parameters<typeof createTestServices>[0] = {}) {
  const t = createTestServices(opts);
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
    expect(screen.getByTestId('account-badge')).toHaveAccessibleName(
      `Contractor ID ${u.contractor_id}`,
    );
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

  it('T-ACCT-1 the full contractor id is shown', async () => {
    const { u } = await openAccount();
    expect(screen.getByText(`Contractor ID ${u.contractor_id}`)).toBeOnTheScreen();
  });

  it('T-ACCT-1 sign out is blocked until the unsent-draft count settles, then warns', async () => {
    const storage = createMemoryStorage();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const keys = storage.keys.bind(storage);
    storage.keys = async (prefix) => {
      await gate;
      return keys(prefix);
    };
    const t = createTestServices({ storage });
    const u = seedSession(t.mock);
    await seedDevice(t, u.user_id).catch(() => {});
    await renderRouter(appRoutes(t.services), { initialUrl: '/account' });
    await screen.findByTestId('account-screen');
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    const confirm = await screen.findByTestId('signout-confirm');
    expect(confirm).toBeDisabled();
    await fireEvent.press(confirm); // a quick tap does nothing
    expect(keychain.has(SESSION_KEY)).toBe(true);
    await act(async () => release());
    await waitFor(() => expect(screen.getByTestId('signout-confirm')).toBeEnabled());
  });

  it('T-ACCT-1 a failed draft count warns instead of reading as zero', async () => {
    const storage = createMemoryStorage();
    storage.keys = async () => {
      throw new Error('storage');
    };
    const t = createTestServices({ storage });
    seedSession(t.mock);
    await renderRouter(appRoutes(t.services), { initialUrl: '/account' });
    await screen.findByTestId('account-screen');
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    expect(await screen.findByTestId('signout-unsent-unknown')).toHaveTextContent(
      ACCOUNT_COPY.unsentUnknown,
    );
    expect(screen.getByTestId('signout-confirm')).toBeEnabled();
  });

  it('T-ACCT-1 the count is reset when the sheet closes', async () => {
    const { t, u } = await openAccount();
    await seedDevice(t, u.user_id);
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await screen.findByTestId('signout-unsent');
    await fireEvent.press(screen.getByTestId('signout-cancel'));
    await waitFor(() => expect(screen.queryByTestId('signout-sheet')).toBeNull());
    await createDraftStore(t.storage).clearAllForUser(u.user_id);
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    expect(screen.queryByTestId('signout-unsent')).toBeNull(); // the old count is not carried over
    await waitFor(() => expect(screen.getByTestId('signout-confirm')).toBeEnabled());
    expect(screen.queryByTestId('signout-unsent')).toBeNull();
  });

  it('T-AUTH-13 the queue wipe never touches another user whose id shares a prefix (u1 vs u10)', async () => {
    const storage = createMemoryStorage();
    await storage.set(queueKey('u1'), 'a');
    await storage.set(`${queueKey('u1')}:corrupt:1`, 'b');
    await storage.set(queueKey('u10'), 'keep');
    await storage.set(`${queueKey('u10')}:corrupt:1`, 'keep');
    await wipeUserData(storage, 'u1');
    expect(await storage.get(queueKey('u1'))).toBeNull();
    expect(await storage.get(`${queueKey('u1')}:corrupt:1`)).toBeNull();
    expect(await storage.get(queueKey('u10'))).toBe('keep');
    expect(await storage.get(`${queueKey('u10')}:corrupt:1`)).toBe('keep');
  });

  it('T-AUTH-13 a partial sign-out (server unreachable) shows its notice on /login after the redirect', async () => {
    const { t } = await openAccount();
    t.mock.scenarios.networkErrorNext(1, { path: '/auth/logout' });
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await fireEvent.press(await screen.findByTestId('signout-confirm'));
    await screen.findByTestId('login-screen');
    expect(await screen.findByText(LOGIN_COPY.notRevoked)).toBeOnTheScreen();
  });

  it('T-AUTH-13 a failed keychain clear shows the device notice on /login', async () => {
    await openAccount();
    (SecureStore.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error('keychain'));
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await fireEvent.press(await screen.findByTestId('signout-confirm'));
    expect(await screen.findByTestId('login-notice')).toHaveTextContent(LOGIN_COPY.notCleared);
  });

  it('T-AUTH-13 a 401 on logout counts as revoked (no notice)', async () => {
    let logout401s = 0;
    await openAccount({
      wrapFetch: (inner) => async (req) => {
        if (new URL(req.url).pathname.endsWith('/auth/logout')) {
          logout401s += 1;
          return new Response('{}', {
            status: 401,
            headers: { 'content-type': 'application/json' },
          });
        }
        return inner(req);
      },
    });
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await fireEvent.press(await screen.findByTestId('signout-confirm'));
    await screen.findByTestId('login-screen');
    expect(logout401s).toBe(1); // the 401 path was really taken
    expect(screen.queryByText(LOGIN_COPY.notRevoked)).toBeNull();
    expect(keychain.has(SESSION_KEY)).toBe(false);
  });

  it('T-AUTH-13 signOut order: pauseSync, then logout POST, then clear, then wipeLive, then storage wipe', async () => {
    const calls: string[] = [];
    const storage = createMemoryStorage();
    const del = storage.delete.bind(storage);
    storage.delete = async (k) => {
      calls.push('storage-wipe');
      return del(k);
    };
    await storage.set(queueKey('u1'), 'q');
    await signOut({
      api: {
        POST: async () => {
          calls.push('logout');
          return { response: new Response(null, { status: 204 }) };
        },
      } as never,
      storage,
      userId: 'u1',
      clearLocalSession: async () => {
        calls.push('clear');
        return { ok: true };
      },
      pauseSync: () => {
        calls.push('pause');
      },
      wipeLive: async () => {
        calls.push('wipeLive');
      },
    });
    expect(calls.slice(0, 4)).toEqual(['pause', 'logout', 'clear', 'wipeLive']);
    expect(calls).toContain('storage-wipe');
    expect(calls.indexOf('storage-wipe')).toBeGreaterThan(calls.indexOf('wipeLive'));
  });

  it('a Support link that cannot open shows a neutral toast', async () => {
    await openAccount();
    jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('no handler'));
    await fireEvent.press(screen.getByTestId('account-support'));
    expect(await screen.findByText(ACCOUNT_COPY.supportFailed)).toBeOnTheScreen();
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

  it('T-AUTH-13 sign-out pauses and wipes the live offline queue: nothing is sent afterwards', async () => {
    const t = createTestServices();
    const u = seedSession(t.mock);
    t.connectivity.set(false);
    // A completion queued earlier (another process / earlier session) for this user.
    const q = createOfflineQueue({
      userId: u.user_id,
      storage: t.storage,
      transport: { uploadPhoto: jest.fn(), complete: jest.fn() } as never,
      connectivity: t.connectivity.port,
    });
    await q.enqueueCompletion(
      WO.arrived,
      {
        failure_code: 'COMP-CONTACTOR',
        actual_fault_matched: true,
        parts_used: [],
        labor_hours: 1,
        technician_id: 'x',
      },
      [],
    );
    expect(await t.storage.keys(queueKey(u.user_id))).not.toEqual([]);
    await renderRouter(appRoutes(t.services), { initialUrl: '/account' });
    await screen.findByTestId('account-screen');
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await fireEvent.press(await screen.findByTestId('signout-confirm'));
    await screen.findByTestId('login-screen');
    expect(await t.storage.keys(queueKey(u.user_id))).toEqual([]);
    await act(async () => {
      t.connectivity.set(true); // reconnect: the paused/cleared queue must not send
    });
    expect(t.mock.db.workorders.find((w) => w.wo_id === WO.arrived)!.completion).toBeNull();
  });
});

describe('sign-out with a live queue (M5-T9 security fixes)', () => {
  it('H1: sign-out mid-flush sends nothing further, and storage ends up empty', async () => {
    const sent: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const t = createTestServices({
      wrapFetch: (inner) => async (req) => {
        const path = new URL(req.url).pathname;
        if (/\/(photos|complete)$/.test(path)) {
          sent.push(path);
          await held; // the first request stays in flight
        }
        return inner(req);
      },
    });
    const u = seedSession(t.mock);
    t.connectivity.set(false);
    for (const n of ['a', 'b']) {
      const id = `file:///docs/${u.user_id}/${n}.jpg`;
      t.photos.files.set(id, new Blob(['x'], { type: 'image/jpeg' }));
    }
    const q = createOfflineQueue({
      userId: u.user_id,
      storage: t.storage,
      transport: { uploadPhoto: jest.fn(), complete: jest.fn() } as never,
      connectivity: t.connectivity.port,
    });
    await q.enqueuePhoto(WO.arrived, `file:///docs/${u.user_id}/a.jpg`);
    await q.enqueuePhoto(WO.arrived, `file:///docs/${u.user_id}/b.jpg`);
    await q.enqueueCompletion(
      WO.arrived,
      {
        failure_code: 'COMP-CONTACTOR',
        actual_fault_matched: true,
        parts_used: [],
        labor_hours: 1,
        technician_id: 'x',
      },
      [],
    );
    await renderRouter(appRoutes(t.services), { initialUrl: '/account' });
    await screen.findByTestId('account-screen');
    await act(async () => {
      t.connectivity.set(true); // the live queue starts flushing: the first photo is in flight
    });
    await waitFor(() => expect(sent).toHaveLength(1));
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await fireEvent.press(await screen.findByTestId('signout-confirm'));
    await act(async () => {
      release();
    });
    await screen.findByTestId('login-screen');
    expect(sent).toHaveLength(1); // only the request already in flight was sent
    expect(await t.storage.keys(queueKey(u.user_id))).toEqual([]);
  });

  it("H2: sign-out deletes this user's stored photo files (not another user's)", async () => {
    const t = createTestServices();
    const u = seedSession(t.mock);
    const mine = `file:///docs/${encodeURIComponent(u.user_id)}/p.jpg`;
    const theirs = 'file:///docs/someone-else/p.jpg';
    t.photos.files.set(mine, new Blob(['x'], { type: 'image/jpeg' }));
    t.photos.files.set(theirs, new Blob(['x'], { type: 'image/jpeg' }));
    await renderRouter(appRoutes(t.services), { initialUrl: '/account' });
    await screen.findByTestId('account-screen');
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await fireEvent.press(await screen.findByTestId('signout-confirm'));
    await screen.findByTestId('login-screen');
    expect(t.photos.files.has(mine)).toBe(false);
    expect(t.photos.files.has(theirs)).toBe(true);
  });
});
