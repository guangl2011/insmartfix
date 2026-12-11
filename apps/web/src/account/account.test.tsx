import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createServerClock, draftKey, queueKey, systemClock } from '@insmartfix/core';
import { axeViolations } from '../../test/axe';
import { detailCachePrefix } from '../jobs';
import { getDraftStore, resetDraftStoreForTests } from '../completion';
import { IdentityProvider, ShellProvider, type ShellPorts } from '../shell';
import { ACCOUNT_COPY, AccountView } from './AccountView';
import { SessionMarker, SessionSweep } from './SessionMarker';
import { SESSION_KEY, wipeUserData } from './wipe';

const replace = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, refresh, push: vi.fn() }),
  usePathname: () => '/account',
}));

const ME = {
  user_id: 'u1',
  name: 'Marco Rossi',
  role: 'contractor',
  tenant_id: 't',
  contractor_id: 'C-204',
  company: 'Rossi HVAC',
} as never;
const WO = '00000000-0000-4000-8000-000000000504';
const ORIGIN = 'http://app.test';

const ls = window.localStorage;
const keysFor = (uid: string) =>
  Object.keys(ls).filter(
    (k) =>
      k.startsWith(`draft:${uid}:`) ||
      k.startsWith(`ifx:wo:${uid}:`) ||
      k === queueKey(uid) ||
      k.startsWith(`${queueKey(uid)}:`),
  );

/** One user's worth of everything the app keeps on the device, plus a second user's, untouched. */
function seed() {
  const draft = (uid: string, wo: string) =>
    JSON.stringify({ v: 1, userId: uid, woId: wo, updatedAt: 1, data: { notes: 'x' } });
  ls.setItem(draftKey('u1', WO), draft('u1', WO));
  ls.setItem(draftKey('u1', 'wo-2'), draft('u1', 'wo-2'));
  ls.setItem(`${detailCachePrefix('u1')}${WO}`, '{"detail":{}}');
  ls.setItem(queueKey('u1'), '[]');
  ls.setItem(`${queueKey('u1')}:meta`, '{}');
  // Another account on the same browser (prefix-collision bait: u10 starts with u1).
  ls.setItem(draftKey('u10', WO), draft('u10', WO));
  ls.setItem(`${detailCachePrefix('u10')}${WO}`, '{"detail":{}}');
  ls.setItem(queueKey('u10'), '[]');
}

function ports(online = true): ShellPorts {
  return {
    connectivity: { isOnline: () => online, subscribe: () => () => {} },
    visibility: { isVisible: () => true, subscribe: () => () => {} },
    clock: createServerClock(systemClock()),
  };
}

function setup(
  opts: { me?: unknown; online?: boolean; fetchImpl?: (r: Request) => Promise<Response> } = {},
) {
  const requests: { url: string; method: string; keysAtCall: string[] }[] = [];
  const fetchImpl =
    opts.fetchImpl ??
    (async (req: Request) => {
      requests.push({ url: req.url, method: req.method, keysAtCall: keysFor('u1') });
      return new Response(null, { status: 204 });
    });
  const view = render(
    <ShellProvider ports={ports(opts.online ?? true)}>
      <IdentityProvider me={(opts.me ?? ME) as never}>
        <AccountView api={{ origin: ORIGIN, fetchImpl }} supportUrl="https://help.test/support" />
      </IdentityProvider>
    </ShellProvider>,
  );
  return { view, requests, user: userEvent.setup() };
}

afterEach(async () => {
  // A debounced autosave from one test must not fire into the next (ls.clear runs before it).
  await getDraftStore().dispose();
});

beforeEach(() => {
  ls.clear();
  resetDraftStoreForTests(null);
  replace.mockClear();
  refresh.mockClear();
});

describe('T-ACCT-1: Account shows identity (FR-8.1)', () => {
  it('shows name, company, a contractor id badge and a support link', async () => {
    setup();
    expect(screen.getByRole('heading', { level: 1, name: 'Account' })).toBeInTheDocument();
    expect(screen.getByTestId('account-name')).toHaveTextContent('Marco Rossi');
    expect(screen.getByTestId('account-company')).toHaveTextContent('Rossi HVAC');
    expect(screen.getByTestId('account-badge')).toHaveTextContent('Contractor ID C-204');
    const support = screen.getByRole('link', { name: /Support/ });
    expect(support).toHaveAttribute('href', 'https://help.test/support');
    expect(support).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('empty: no company or contractor id hides those rows; no name falls back', () => {
    setup({ me: { user_id: 'u1', name: '', role: 'contractor', tenant_id: 't' } });
    expect(screen.getByTestId('account-name')).toHaveTextContent(ACCOUNT_COPY.fallbackName);
    expect(screen.queryByTestId('account-company')).not.toBeInTheDocument();
    expect(screen.queryByTestId('account-badge')).not.toBeInTheDocument();
  });

  it('has no serious axe violations, with the sheet open too', async () => {
    const { view, user } = setup();
    expect(await axeViolations(view.container)).toEqual([]);
    await user.click(screen.getByTestId('action-primary'));
    await screen.findByRole('dialog');
    expect(await axeViolations(document.body)).toEqual([]);
  });

  it('one brand primary, in the sticky action bar', () => {
    setup();
    const primaries = document.querySelectorAll('[data-variant="primary"]');
    expect(primaries).toHaveLength(1);
    expect(screen.getByTestId('action-bar')).toContainElement(primaries[0] as HTMLElement);
  });

  it('offline: still shows the cached identity; Sign out is held with a reason', () => {
    setup({ online: false });
    expect(screen.getByTestId('account-name')).toHaveTextContent('Marco Rossi');
    expect(screen.getByTestId('action-primary')).toBeDisabled();
    expect(screen.getByTestId('action-hint')).toHaveTextContent(ACCOUNT_COPY.offline);
  });
});

describe('T-ACCT-1: unsent-draft warning (mirrors mobile M5-T10)', () => {
  it('no drafts: confirm sheet has no warning', async () => {
    const { user } = setup();
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByText(ACCOUNT_COPY.confirmBody)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('signout-confirm')).toBeEnabled());
    expect(screen.queryByTestId('signout-unsent')).not.toBeInTheDocument();
  });

  it('warns with the count (singular and plural) from core listUnsent', async () => {
    seed();
    const { user } = setup();
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByTestId('signout-unsent')).toHaveTextContent(ACCOUNT_COPY.unsent(2));
    expect(ACCOUNT_COPY.unsent(1)).toBe(
      'You have 1 unsent job report on this device. Signing out will delete it.',
    );
    expect(ACCOUNT_COPY.unsent(3)).toBe(
      'You have 3 unsent job reports on this device. Signing out will delete them.',
    );
  });

  it('counts a draft that is still only in the pending autosave', async () => {
    getDraftStore().save('u1', WO, { notes: 'typing' } as never);
    const { user } = setup();
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByTestId('signout-unsent')).toHaveTextContent(ACCOUNT_COPY.unsent(1));
  });

  it('a failed count is "unknown", never zero, and Cancel keeps everything', async () => {
    seed();
    resetDraftStoreForTests({
      listUnsent: () => Promise.reject(new Error('boom')),
      dispose: async () => {},
    } as never);
    const { user, requests } = setup();
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByTestId('signout-unsent-unknown')).toHaveTextContent(
      ACCOUNT_COPY.unsentUnknown,
    );
    await user.click(screen.getByTestId('signout-cancel'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(requests).toHaveLength(0);
    expect(keysFor('u1')).not.toHaveLength(0);
  });
});

describe('T-ACCT-1 + T-AUTH-13: sign out (FR-8.1, D11)', () => {
  it('calls POST /api/auth/logout BEFORE clearing local state, then wipes and goes to /login', async () => {
    seed();
    ls.setItem(SESSION_KEY, 'u1');
    const { user, requests } = setup();
    await user.click(screen.getByTestId('action-primary'));
    await user.click(await screen.findByTestId('signout-confirm'));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ url: `${ORIGIN}/api/auth/logout`, method: 'POST' });
    // At the moment the request went out, the local data was still there.
    expect(requests[0]!.keysAtCall.length).toBeGreaterThan(0);

    // Release-blocking: nothing of this user remains.
    expect(keysFor('u1')).toEqual([]);
    expect(Object.keys(ls).filter((k) => /^(draft:u1:|ifx:wo:u1:)/.test(k))).toEqual([]);
    expect(ls.getItem(SESSION_KEY)).toBeNull();
    // The other account on this browser is untouched.
    expect(keysFor('u10')).toHaveLength(3);
    expect(refresh).toHaveBeenCalled();
  });

  it('tells the user on /login when the server could not end the session everywhere', async () => {
    const { user } = setup({
      fetchImpl: async () => new Response(null, { status: 204, headers: { 'x-ifx-revoked': '0' } }),
    });
    await user.click(screen.getByTestId('action-primary'));
    await user.click(await screen.findByTestId('signout-confirm'));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login?notice=not-revoked'));
  });

  it('a failed wipe is reported and keeps the marker so /login retries it', async () => {
    ls.setItem(SESSION_KEY, 'u1');
    resetDraftStoreForTests({
      listUnsent: async () => [],
      clearAllForUser: () => Promise.reject(new Error('blocked')),
      dispose: async () => {},
    } as never);
    const { user } = setup();
    await user.click(screen.getByTestId('action-primary'));
    await user.click(await screen.findByTestId('signout-confirm'));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login?notice=wipe-failed'));
    expect(ls.getItem(SESSION_KEY)).toBe('u1');
  });

  it('drops a pending autosave so it cannot be written back after the wipe', async () => {
    getDraftStore().save('u1', WO, { notes: 'late' } as never);
    const { user } = setup();
    await user.click(screen.getByTestId('action-primary'));
    await user.click(await screen.findByTestId('signout-confirm'));
    await waitFor(() => expect(replace).toHaveBeenCalled());
    await act(async () => {
      await getDraftStore().flush();
    });
    expect(keysFor('u1')).toEqual([]);
  });

  it('offline or a failed request: stays signed in, keeps data, shows an error with Retry', async () => {
    seed();
    let fail = true;
    const { user } = setup({
      fetchImpl: async () => {
        if (fail) throw new TypeError('network');
        return new Response(null, { status: 204 });
      },
    });
    await user.click(screen.getByTestId('action-primary'));
    await user.click(await screen.findByTestId('signout-confirm'));
    expect(await screen.findByRole('alert')).toHaveTextContent(ACCOUNT_COPY.failed);
    expect(replace).not.toHaveBeenCalled();
    expect(keysFor('u1')).toHaveLength(5); // nothing wiped while the cookie is still live
    fail = false;
    await user.click(screen.getByTestId('signout-confirm'));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(keysFor('u1')).toEqual([]);
  });

  it('a 5xx from the BFF is a failure too (the cookie was not cleared)', async () => {
    seed();
    const { user } = setup({ fetchImpl: async () => new Response(null, { status: 500 }) });
    await user.click(screen.getByTestId('action-primary'));
    await user.click(await screen.findByTestId('signout-confirm'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(keysFor('u1')).toHaveLength(5);
  });
});

describe('wipeUserData (FR-8.1)', () => {
  it('removes drafts, cached packets and the queue for exactly this user', async () => {
    seed();
    await wipeUserData('u1');
    expect(keysFor('u1')).toEqual([]);
    expect(keysFor('u10')).toHaveLength(3);
  });

  it('survives one failing delete and still clears the rest', async () => {
    seed();
    const real = Storage.prototype.removeItem;
    const spy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
      this: Storage,
      k: string,
    ) {
      if (k === queueKey('u1')) throw new Error('blocked');
      real.call(this, k);
    });
    try {
      await wipeUserData('u1');
    } finally {
      spy.mockRestore();
    }
    expect(keysFor('u1').filter((k) => k !== queueKey('u1'))).toEqual([]);
  });
});

describe('T-AUTH-13: session expiry wipes too (FR-8.1)', () => {
  it('a signed-in session leaves a marker for the signed-in user', async () => {
    render(
      <IdentityProvider me={ME}>
        <SessionMarker />
      </IdentityProvider>,
    );
    await waitFor(() => expect(ls.getItem(SESSION_KEY)).toBe('u1'));
  });

  it('a different user signing in on this browser wipes the previous user first', async () => {
    seed();
    ls.setItem(SESSION_KEY, 'u1');
    render(
      <IdentityProvider me={{ ...(ME as object), user_id: 'u10' } as never}>
        <SessionMarker />
      </IdentityProvider>,
    );
    await waitFor(() => expect(ls.getItem(SESSION_KEY)).toBe('u10'));
    expect(keysFor('u1')).toEqual([]);
    expect(keysFor('u10')).toHaveLength(3);
  });

  it('reaching /login with a dead session (401) wipes the previous user: no draft:<uid>:* or ifx:wo:<uid>:* remain', async () => {
    seed();
    ls.setItem(SESSION_KEY, 'u1');
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 401 }));
    render(<SessionSweep api={{ origin: ORIGIN, fetchImpl }} />);
    await waitFor(() => expect(ls.getItem(SESSION_KEY)).toBeNull());
    expect(keysFor('u1')).toEqual([]);
    expect(Object.keys(ls).filter((k) => /^(draft:u1:|ifx:wo:u1:)/.test(k))).toEqual([]);
    expect(keysFor('u10')).toHaveLength(3);
  });

  it('a still-valid session visiting /login keeps its data', async () => {
    seed();
    ls.setItem(SESSION_KEY, 'u1');
    const fetchImpl = vi.fn(async () => Response.json({ user_id: 'u1' }));
    render(<SessionSweep api={{ origin: ORIGIN, fetchImpl }} />);
    await waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    expect(keysFor('u1')).toHaveLength(5);
    expect(ls.getItem(SESSION_KEY)).toBe('u1');
  });

  it('offline or a server error is not proof of expiry: keeps the data and the marker', async () => {
    seed();
    ls.setItem(SESSION_KEY, 'u1');
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('network');
    });
    render(<SessionSweep api={{ origin: ORIGIN, fetchImpl }} />);
    await waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    expect(keysFor('u1')).toHaveLength(5);
    expect(ls.getItem(SESSION_KEY)).toBe('u1');
  });

  it('a sign-in that lands while the check is in flight is never swept', async () => {
    seed();
    ls.setItem(SESSION_KEY, 'u1');
    let answer!: (r: Response) => void;
    const fetchImpl = vi.fn(() => new Promise<Response>((r) => (answer = r)));
    render(<SessionSweep api={{ origin: ORIGIN, fetchImpl }} />);
    await waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    ls.setItem(SESSION_KEY, 'u10'); // another account signed in meanwhile
    answer(new Response('{}', { status: 401 }));
    await new Promise((r) => setTimeout(r, 50));
    expect(keysFor('u1')).toHaveLength(5);
    expect(ls.getItem(SESSION_KEY)).toBe('u10');
  });

  it('no marker: nothing to sweep and no request is made', () => {
    const fetchImpl = vi.fn();
    render(<SessionSweep api={{ origin: ORIGIN, fetchImpl }} />);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
