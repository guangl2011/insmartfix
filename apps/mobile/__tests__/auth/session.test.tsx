import * as SecureStore from 'expo-secure-store';
import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Text } from 'react-native';
import {
  SESSION_KEY,
  PENDING_CLEAR_KEY,
  SessionProvider,
  useSession,
  type Session,
} from '../../src/auth';
import { ServicesProvider } from '../../src/data';
import { createTestServices } from '../helpers/services';
import { keychain, seedSession } from '../helpers/session';

const captured: { current: Session | null } = { current: null };
const live = () => captured.current!;
function Probe() {
  const s = useSession();
  useEffect(() => {
    captured.current = s;
  });
  return <Text>{s.status}</Text>;
}

async function mount(opts: Parameters<typeof createTestServices>[0] = {}) {
  const t = createTestServices(opts);
  const u = seedSession(t.mock);
  await render(
    <ServicesProvider services={t.services}>
      <SessionProvider>
        <Probe />
      </SessionProvider>
    </ServicesProvider>,
  );
  await waitFor(() => expect(live().status).toBe('signedIn'));
  return { t, u };
}

describe('session hardening (M5-T3 follow-up)', () => {
  it('T-AUTH-5 clearLocalSession awaits the keychain delete before reporting signed out', async () => {
    await mount();
    let release!: () => void;
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<void>(
          (r) =>
            (release = () => {
              keychain.delete(SESSION_KEY);
              r();
            }),
        ),
    );
    let done: Promise<unknown> | undefined;
    await act(async () => {
      done = live().clearLocalSession();
    });
    expect(live().status).toBe('signedIn'); // not yet: the delete is still pending
    await act(async () => {
      release();
      await done;
    });
    expect(live().status).toBe('signedOut');
    expect(keychain.has(SESSION_KEY)).toBe(false);
  });

  it('T-AUTH-5 a failed keychain delete is surfaced and retried on the next launch', async () => {
    await mount();
    (SecureStore.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error('keychain'));
    let result: Awaited<ReturnType<Session['clearLocalSession']>> | undefined;
    await act(async () => {
      result = await live().clearLocalSession();
    });
    expect(result?.ok).toBe(false);
    expect(live().status).toBe('signedOut');
    expect(keychain.has(SESSION_KEY)).toBe(true); // token may remain on the device
    expect(keychain.get(PENDING_CLEAR_KEY)).toBe('1');

    // Next launch: the pending clear is retried and the stored session is NOT restored.
    await render(
      <ServicesProvider services={createTestServices().services}>
        <SessionProvider>
          <Probe />
        </SessionProvider>
      </ServicesProvider>,
    );
    await waitFor(() => expect(keychain.has(SESSION_KEY)).toBe(false));
    expect(keychain.has(PENDING_CLEAR_KEY)).toBe(false);
    expect(live().status).toBe('signedOut');
  });

  it('T-AUTH-5 a late 401 for an old token does not sign out a newer session', async () => {
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    const { t } = await mount({
      wrapFetch: (inner) => async (req) => {
        if (new URL(req.url).pathname.endsWith('/me/schedule')) {
          await held;
          return new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED' } }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          });
        }
        return inner(req);
      },
    });
    expect(t).toBeTruthy();
    const p = live().api.GET('/v1/me/schedule'); // in flight with Marco's token
    await act(async () => {
      await live().signIn('ana@test.insmart.ai', 'pw'); // a newer session, a different token
    });
    expect(live().user?.name).toMatch(/Ana/);
    await act(async () => {
      answer();
      await p;
    });
    expect(live().status).toBe('signedIn');
    expect(live().user?.name).toMatch(/Ana/);
  });

  it('T-AUTH-5 a 401 for the CURRENT token still signs out', async () => {
    await mount({
      wrapFetch: (inner) => async (req) =>
        new URL(req.url).pathname.endsWith('/me/schedule')
          ? new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } })
          : inner(req),
    });
    await act(async () => {
      await live().api.GET('/v1/me/schedule');
    });
    await waitFor(() => expect(live().status).toBe('signedOut'));
  });

  it('T-AUTH-5 signing in after a failed clear drops the pending flag, so the new session survives relaunch', async () => {
    await mount();
    (SecureStore.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error('keychain'));
    await act(async () => {
      await live().clearLocalSession();
    });
    expect(keychain.get(PENDING_CLEAR_KEY)).toBe('1');
    await act(async () => {
      await live().signIn('marco@test.insmart.ai', 'pw');
    });
    expect(keychain.has(PENDING_CLEAR_KEY)).toBe(false);
    const t2 = createTestServices();
    await render(
      <ServicesProvider services={t2.services}>
        <SessionProvider>
          <Probe />
        </SessionProvider>
      </ServicesProvider>,
    );
    await waitFor(() => expect(live().status).toBe('signedIn'));
    expect(keychain.has(SESSION_KEY)).toBe(true);
  });

  it('T-AUTH-5 a retry that fails again at launch keeps the flag and still does not restore', async () => {
    await mount();
    (SecureStore.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error('keychain'));
    await act(async () => {
      await live().clearLocalSession();
    });
    (SecureStore.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error('keychain again'));
    await render(
      <ServicesProvider services={createTestServices().services}>
        <SessionProvider>
          <Probe />
        </SessionProvider>
      </ServicesProvider>,
    );
    await waitFor(() => expect(live().status).toBe('signedOut'));
    expect(keychain.get(PENDING_CLEAR_KEY)).toBe('1');
    expect(keychain.has(SESSION_KEY)).toBe(true);
  });

  it('T-AUTH-5 fails closed when the pending-clear flag cannot be read', async () => {
    const t = createTestServices();
    seedSession(t.mock);
    (SecureStore.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error('keychain'));
    await render(
      <ServicesProvider services={t.services}>
        <SessionProvider>
          <Probe />
        </SessionProvider>
      </ServicesProvider>,
    );
    await waitFor(() => expect(keychain.has(SESSION_KEY)).toBe(false));
    expect(live().status).toBe('signedOut');
  });

  it('T-AUTH-5 a stale clear cannot overwrite a newer sign-in', async () => {
    await mount();
    let release!: () => void;
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementationOnce(
      () => new Promise<void>((r) => (release = r)),
    );
    let clearing!: Promise<unknown>;
    await act(async () => {
      clearing = live().clearLocalSession();
    });
    let signing!: Promise<unknown>;
    await act(async () => {
      signing = live().signIn('marco@test.insmart.ai', 'pw'); // waits for the clear
    });
    await act(async () => {
      release();
      await clearing;
      await signing;
    });
    expect(live().status).toBe('signedIn');
    expect(keychain.has(SESSION_KEY)).toBe(true);
  });
});
