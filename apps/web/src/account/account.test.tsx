import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createServerClock, draftKey, queueKey, systemClock } from '@insmartfix/core';
import { axeViolations } from '../../test/axe';
import { detailCachePrefix } from '../jobs';
import { createPhotoStore, resetPhotoStoreForTests } from '../adapters/photos';
import { getDraftStore, resetDraftStoreForTests } from '../completion';
import { getLiveQueue, resetLiveQueueForTests } from '../completion/liveQueue';
import { IdentityProvider, ShellProvider, type ShellPorts } from '../shell';
import { ACCOUNT_COPY, AccountView } from './AccountView';
import { PendingWipe, SessionMarker } from './SessionMarker';
import { SESSION_KEY, WIPE_PENDING_KEY, wipeUserData } from './wipe';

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

  it('Sign out is neutral, not the brand primary (design 7.1, NFR-4)', () => {
    setup();
    expect(document.querySelectorAll('[data-variant="primary"]')).toHaveLength(0);
    const out = screen.getByTestId('action-primary');
    expect(out).toHaveAttribute('data-variant', 'secondary');
    expect(screen.getByTestId('action-bar')).toContainElement(out);
  });

  it('shows a short Contractor ID instead of a raw UUID', () => {
    setup({
      me: {
        user_id: 'u1',
        name: 'Marco',
        role: 'contractor',
        tenant_id: 't',
        contractor_id: '3f2b8c1e-9a4d-4e7b-8c55-0123456789ab',
      },
    });
    const badge = screen.getByTestId('account-badge');
    expect(badge).toHaveTextContent('Contractor ID 3f2b8c1e');
    expect(badge).not.toHaveTextContent('9a4d');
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

  it('a failed wipe is reported, remembered, and retried when /login opens', async () => {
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
    expect(JSON.parse(ls.getItem(WIPE_PENDING_KEY)!)).toEqual(['u1']);
    // /login finishes it (storage is healthy again): nothing of u1 remains, u10 is untouched.
    seed();
    resetDraftStoreForTests(null);
    render(<PendingWipe />);
    await waitFor(() => expect(ls.getItem(WIPE_PENDING_KEY)).toBeNull());
    expect(keysFor('u1')).toEqual([]);
    expect(keysFor('u10')).toHaveLength(3);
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

describe("T-AUTH-13: session expiry KEEPS the same user's work; a different user wipes it (FR-8.1, FR-7.2)", () => {
  it('a signed-in session leaves a marker for the signed-in user', async () => {
    render(
      <IdentityProvider me={ME}>
        <SessionMarker />
      </IdentityProvider>,
    );
    await waitFor(() => expect(ls.getItem(SESSION_KEY)).toBe('u1'));
  });

  it('expiry: /login opens with a dead session and touches nothing, no request is made', async () => {
    seed();
    ls.setItem(SESSION_KEY, 'u1');
    const fetchImpl = vi.fn();
    vi.stubGlobal('fetch', fetchImpl);
    try {
      render(<PendingWipe />);
      await new Promise((r) => setTimeout(r, 50));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(keysFor('u1')).toHaveLength(5);
    expect(ls.getItem(SESSION_KEY)).toBe('u1');
  });

  it('the SAME user signing in again resumes: drafts, cached packets and the queue are all still there', async () => {
    seed();
    ls.setItem(SESSION_KEY, 'u1');
    render(
      <IdentityProvider me={ME}>
        <SessionMarker />
      </IdentityProvider>,
    );
    await waitFor(() => expect(ls.getItem(SESSION_KEY)).toBe('u1'));
    await new Promise((r) => setTimeout(r, 50));
    expect(keysFor('u1')).toHaveLength(5);
  });

  it('a DIFFERENT user signing in wipes the previous user first: no draft, ifx:wo or queue key remains', async () => {
    seed();
    ls.setItem(SESSION_KEY, 'u1');
    render(
      <IdentityProvider me={{ ...(ME as object), user_id: 'u10' } as never}>
        <SessionMarker />
      </IdentityProvider>,
    );
    await waitFor(() => expect(ls.getItem(SESSION_KEY)).toBe('u10'));
    expect(keysFor('u1')).toEqual([]);
    expect(Object.keys(ls).filter((k) => /^(draft:u1:|ifx:wo:u1:|queue:u1(:|$))/.test(k))).toEqual(
      [],
    );
    expect(keysFor('u10')).toHaveLength(3);
  });

  it('a stale pending-wipe flag for the user who just signed in is cleared, so a later expiry cannot wipe their new work', async () => {
    seed();
    ls.setItem(SESSION_KEY, 'u1');
    ls.setItem(WIPE_PENDING_KEY, 'u1');
    render(
      <IdentityProvider me={ME}>
        <SessionMarker />
      </IdentityProvider>,
    );
    await waitFor(() => expect(ls.getItem(WIPE_PENDING_KEY)).toBeNull());
    cleanup();
    render(<PendingWipe />);
    await new Promise((r) => setTimeout(r, 30));
    expect(keysFor('u1')).toHaveLength(5);
  });

  it('no pending wipe: nothing to do', async () => {
    seed();
    render(<PendingWipe />);
    await new Promise((r) => setTimeout(r, 30));
    expect(keysFor('u1')).toHaveLength(5);
  });
});

describe('T-ACCT-1: sign-out and user switch leave no queue, photo blob, draft or cached packet (FR-8.1)', () => {
  const kv = () => {
    const m = new Map<string, Blob>();
    return {
      m,
      get: async (k: string) => m.get(k),
      set: async (k: string, v: Blob) => void m.set(k, v),
      del: async (k: string) => void m.delete(k),
      keys: async () => [...m.keys()],
    };
  };
  const jpeg = () => new Blob([new Uint8Array(2)], { type: 'image/jpeg' });
  const report = {
    failure_code: 'A',
    actual_fault_matched: true,
    parts_used: [],
    labor_hours: 1,
    technician_id: 'Marco',
  };

  /** u1 has a queued report with a photo (live queue), u10 has stored photo blobs of its own. */
  async function seedQueued() {
    const store = kv();
    const photos = createPhotoStore(store);
    resetPhotoStoreForTests(photos);
    seed();
    const id = await photos.put('u1', WO, jpeg());
    await photos.put('u10', WO, jpeg());
    const requests: Request[] = [];
    const { queue } = getLiveQueue(
      'u1',
      {
        connectivity: { isOnline: () => false, subscribe: () => () => {} },
        visibility: { isVisible: () => true, subscribe: () => () => {} },
      },
      {
        photos,
        api: {
          origin: ORIGIN,
          fetchImpl: async (r: Request) => {
            requests.push(r);
            return Response.json({ photo_id: 'x', calibration_label: 'ok', record_updated: true });
          },
        },
      },
    );
    await queue.enqueueCompletion(WO, report, [{ local_id: id }]);
    expect(ls.getItem(queueKey('u1'))).toContain(WO);
    return { store, queue, requests };
  }

  const photoKeys = (store: { m: Map<string, Blob> }, uid: string) =>
    [...store.m.keys()].filter((k) => k.startsWith(`photo:${encodeURIComponent(uid)}:`));

  afterEach(() => {
    resetPhotoStoreForTests(null);
    resetLiveQueueForTests();
  });

  it('sign-out: the live queue is stopped and emptied, its photos are gone, the other user is untouched', async () => {
    const { store, queue, requests } = await seedQueued();
    const { user } = setup();
    await user.click(screen.getByTestId('action-primary'));
    await user.click(await screen.findByTestId('signout-confirm'));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));

    expect(keysFor('u1')).toEqual([]);
    expect(ls.getItem(queueKey('u1'))).toBeNull();
    expect(photoKeys(store, 'u1')).toEqual([]);
    expect(await queue.list()).toEqual([]);
    expect(photoKeys(store, 'u10')).toHaveLength(1);
    expect(keysFor('u10')).toHaveLength(3);
    // The disposed queue never sends again, even when told to.
    await queue.flush();
    expect(requests).toHaveLength(0);
  });

  it('sign-out still completes when deleting the photos fails, and says the wipe failed', async () => {
    seed();
    resetPhotoStoreForTests({
      removeAll: () => Promise.reject(new Error('IndexedDB blocked')),
    } as never);
    const { user } = setup();
    await user.click(screen.getByTestId('action-primary'));
    await user.click(await screen.findByTestId('signout-confirm'));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login?notice=wipe-failed'));
    // Everything else was still wiped; the failed part is retried when /login opens.
    expect(keysFor('u1')).toEqual([]);
    expect(JSON.parse(ls.getItem(WIPE_PENDING_KEY)!)).toEqual(['u1']);
  });

  it('a different user signing in wipes the previous user: no queue, no photo blobs, no drafts, no cached packets', async () => {
    const { store } = await seedQueued();
    ls.setItem(SESSION_KEY, 'u1');
    render(
      <IdentityProvider me={{ ...(ME as object), user_id: 'u10' } as never}>
        <SessionMarker />
      </IdentityProvider>,
    );
    await waitFor(() => expect(ls.getItem(SESSION_KEY)).toBe('u10'));
    await waitFor(() => expect(photoKeys(store, 'u1')).toEqual([]));
    expect(keysFor('u1')).toEqual([]);
    expect(ls.getItem(queueKey('u1'))).toBeNull();
    expect(photoKeys(store, 'u10')).toHaveLength(1);
  });

  it('session expiry for the SAME user keeps the queued report and its photo', async () => {
    const { store } = await seedQueued();
    ls.setItem(SESSION_KEY, 'u1');
    render(<PendingWipe />);
    await new Promise((r) => setTimeout(r, 50));
    expect(ls.getItem(queueKey('u1'))).toContain(WO);
    expect(photoKeys(store, 'u1')).toHaveLength(1);
  });
});
