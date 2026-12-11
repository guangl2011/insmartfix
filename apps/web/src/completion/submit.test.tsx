import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createServerClock, type ClockPort } from '@insmartfix/core';
import type { WorkOrderDetail } from '@insmartfix/contracts';
import { axeViolations } from '../../test/axe';
import { createPhotoStore, type ImageDeps, type KeyValue } from '../adapters/photos';
import { IdentityProvider, ShellProvider, type ShellPorts } from '../shell';
import { CompletionScreen, COMPLETION_COPY } from './CompletionScreen';
import { getDraftStore, resetDraftStoreForTests } from './draftStore';
import { disposeLiveQueue, resetLiveQueueForTests } from './liveQueue';
import { QueueRunner } from './QueueRunner';
import { coerceDraft } from './useCompletionDraft';

const replace = vi.fn();
const router = { push: vi.fn(), replace, refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/x' }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));

const NOW = Date.parse('2026-12-10T12:00:00Z');
const WO = '00000000-0000-4000-8000-000000000504';
const ME = { user_id: 'u1', name: 'Marco', role: 'contractor', tenant_id: 't' } as never;
const CODES = [
  { code: 'RTU-FAN', subtype: 'RTU', component_group: 'Fan', label: 'Fan motor failed' },
  { code: 'RTU-COMP', subtype: 'RTU', component_group: 'Compressor', label: 'Compressor seized' },
];
const detail = {
  server_time: new Date(NOW).toISOString(),
  wo_id: WO,
  asset: { id: 'a1', name: 'RTU-04', subtype: 'RTU' },
  site: { name: 'Midtown Tower', location: 'Roof' },
  dispatch_state: 'IN_PROGRESS',
  lifecycle_stage: 'ARRIVED',
  predicted_failure_code: 'RTU-COMP',
} as unknown as WorkOrderDetail;

const OK = () =>
  Response.json({
    server_time: new Date(NOW).toISOString(),
    calibration_label: 'MATCH',
    record_updated: true,
  });
const failure = (status: number, code = 'INTERNAL') =>
  Response.json(
    { error: { code, message: 'nope' }, server_time: new Date(NOW).toISOString() },
    { status },
  );

type Route = (req: Request, n: number) => Response | Promise<Response>;

function memoryKv(): KeyValue {
  const map = new Map<string, Blob>();
  return {
    get: async (k) => map.get(k),
    set: async (k, v) => void map.set(k, v),
    del: async (k) => void map.delete(k),
    keys: async () => [...map.keys()],
  };
}

/** A decoder that reports a big picture and records the size it was asked to draw. */
function imageDeps(width = 4000, height = 3000) {
  const drawn: Array<{ w: number; h: number }> = [];
  const deps: ImageDeps = {
    decode: async () => ({ width, height, source: {}, close() {} }),
    encode: async (_s, w, h) => (drawn.push({ w, h }), new Blob(['jpeg'], { type: 'image/jpeg' })),
  };
  return { deps, drawn };
}

let online = true;
const connection = new Set<(o: boolean) => void>();

function setup(
  opts: {
    complete?: Route;
    photos?: Route;
    online?: boolean;
    image?: ReturnType<typeof imageDeps>;
    store?: ReturnType<typeof createPhotoStore>;
    runner?: boolean;
  } = {},
) {
  online = opts.online ?? true;
  const device: ClockPort = {
    now: () => NOW,
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
  };
  const ports: ShellPorts = {
    connectivity: {
      isOnline: () => online,
      subscribe: (l) => (connection.add(l), () => connection.delete(l)),
    },
    visibility: { isVisible: () => true, subscribe: () => () => {} },
    clock: createServerClock(device),
  };
  const completes: Request[] = [];
  const completeBodies: unknown[] = [];
  const uploads: Request[] = [];
  const all: Request[] = [];
  const fetchImpl = async (req: Request) => {
    all.push(req.clone());
    const path = new URL(req.url).pathname;
    if (path.endsWith('/complete')) {
      completes.push(req.clone());
      completeBodies.push(await req.clone().json());
      return (opts.complete ?? OK)(req, completes.length);
    }
    if (path.endsWith('/photos')) {
      uploads.push(req.clone());
      return (opts.photos ?? (() => Response.json({ photo_id: `srv-${uploads.length}` })))(
        req,
        uploads.length,
      );
    }
    return Response.json({ server_time: new Date(NOW).toISOString(), failure_codes: CODES });
  };
  const store = opts.store ?? createPhotoStore(memoryKv());
  const image = opts.image ?? imageDeps();
  const tree = (screenShown: boolean) => (
    <ShellProvider ports={ports}>
      <IdentityProvider me={ME}>
        {opts.runner ? (
          <QueueRunner deps={{ api: { origin: 'http://app.test', fetchImpl }, photos: store }} />
        ) : null}
        {screenShown ? (
          <CompletionScreen
            detail={detail}
            api={{ origin: 'http://app.test', fetchImpl }}
            photoStore={store}
            imageDeps={image.deps}
          />
        ) : null}
      </IdentityProvider>
    </ShellProvider>
  );
  const view = render(tree(true));
  return {
    view,
    leaveForm: () => view.rerender(tree(false)),
    user: userEvent.setup(),
    completes,
    completeBodies,
    uploads,
    all,
    store,
    image,
    setOnline: (o: boolean) => {
      online = o;
      act(() => connection.forEach((l) => l(o)));
    },
  };
}

async function fillValid(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByTestId('failure-code-RTU-FAN'));
  await user.click(screen.getByTestId('matched-yes'));
  await user.type(screen.getByTestId('labor-hours'), '1.5');
  await user.type(screen.getByTestId('notes'), 'Replaced the fan motor');
}

const submit = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByTestId('action-primary'));

beforeEach(() => {
  window.localStorage.clear();
  resetDraftStoreForTests(null);
  resetLiveQueueForTests();
  replace.mockClear();
  connection.clear();
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL() {} }),
  );
});
afterEach(async () => {
  await disposeLiveQueue();
});

describe('T-COMP-4: a failed submit keeps the data and Retry resends the same report (FR-7.3)', () => {
  it('500: says so, keeps the form filled, and Retry succeeds with the SAME key and body', async () => {
    const { user, completes, completeBodies } = setup({
      complete: (_r, n) => (n === 1 ? failure(500) : OK()),
    });
    await fillValid(user);
    await submit(user);

    const err = await screen.findByTestId('completion-failed');
    expect(err).toHaveTextContent("Couldn't submit — your entry is saved.");
    expect(screen.getByTestId('notes')).toHaveValue('Replaced the fan motor');
    expect(screen.getByTestId('failure-code-RTU-FAN')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Retry submit');
    expect(within(err).getByRole('button', { name: 'Retry' })).toBeEnabled();

    await user.click(within(err).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('completion-success')).toBeInTheDocument();
    expect(completes).toHaveLength(2);
    const keys = completes.map((r) => r.headers.get('idempotency-key'));
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(completeBodies[1]).toEqual(completeBodies[0]);
  });

  it('timeout (no response): the same message and Retry, one queue item, one key', async () => {
    const { user, completes } = setup({
      complete: (_r, n) => {
        if (n === 1) throw new TypeError('network timeout');
        return OK();
      },
    });
    await fillValid(user);
    await submit(user);
    expect(await screen.findByTestId('completion-failed')).toBeInTheDocument();
    // Pressing the primary (now "Retry submit") never queues a second completion.
    await submit(user);
    expect(await screen.findByTestId('completion-success')).toBeInTheDocument();
    expect(completes).toHaveLength(2);
    expect(completes[1]!.headers.get('idempotency-key')).toBe(
      completes[0]!.headers.get('idempotency-key'),
    );
    const stored = JSON.parse(window.localStorage.getItem('queue:u1') ?? '{"items":[]}');
    expect(stored.items).toHaveLength(0);
  });

  it('does not send the client technician as an identity: no contractor_id, no token', async () => {
    const { user, completes, completeBodies } = setup();
    await fillValid(user);
    await user.clear(screen.getByTestId('technician'));
    await user.type(screen.getByTestId('technician'), 'Someone Else');
    await submit(user);
    await screen.findByTestId('completion-success');
    const req = completes[0]!;
    expect(new URL(req.url).pathname).toBe(`/api/v1/workorders/${WO}/complete`);
    expect(req.headers.has('authorization')).toBe(false);
    expect(JSON.stringify(completeBodies[0])).not.toMatch(/contractor/i);
    // It is only the self-reported name (FR-7.1), carried in the body.
    expect(completeBodies[0]).toMatchObject({ technician_id: 'Someone Else' });
  });

  it('a 4xx the server will never accept: says so, and Submit again makes a NEW report with a new key', async () => {
    const { user, completes } = setup({
      complete: (_r, n) => (n === 1 ? failure(422, 'VALIDATION_ERROR') : OK()),
    });
    await fillValid(user);
    await submit(user);
    expect(await screen.findByTestId('completion-rejected')).toHaveTextContent(
      COMPLETION_COPY.rejected,
    );
    await user.clear(screen.getByTestId('notes'));
    await user.type(screen.getByTestId('notes'), 'Fixed the notes');
    await submit(user);
    expect(await screen.findByTestId('completion-success')).toBeInTheDocument();
    expect(completes).toHaveLength(2);
    expect(completes[1]!.headers.get('idempotency-key')).not.toBe(
      completes[0]!.headers.get('idempotency-key'),
    );
  });

  it('409 ALREADY_COMPLETED: says the job is already completed and offers the Inbox only', async () => {
    const { user } = setup({ complete: () => failure(409, 'ALREADY_COMPLETED') });
    await fillValid(user);
    await submit(user);
    expect(await screen.findByTestId('completion-conflict')).toHaveTextContent(
      COMPLETION_COPY.conflict,
    );
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Back to Inbox');
  });

  it('401: keeps the report and asks to sign in again', async () => {
    const { user } = setup({ complete: () => failure(401, 'UNAUTHENTICATED') });
    await fillValid(user);
    await submit(user);
    await waitFor(() =>
      expect(screen.getByTestId('completion-auth')).toHaveTextContent(COMPLETION_COPY.auth),
    );
    expect(screen.getByTestId('completion-signin')).toHaveAttribute('href', '/login');
    expect(screen.getByTestId('notes')).toHaveValue('Replaced the fan motor');
  });

  it('an invalid form sends nothing, shows every error, and says how many', async () => {
    const { user, completes } = setup();
    await screen.findByTestId('technician');
    await submit(user);
    expect(await screen.findByText('Fix 3 fields below.')).toBeInTheDocument();
    expect(screen.getByTestId('error-failure_code')).toBeInTheDocument();
    expect(screen.getByTestId('error-actual_fault_matched')).toBeInTheDocument();
    expect(screen.getByTestId('error-labor_hours')).toBeInTheDocument();
    expect(completes).toHaveLength(0);
  });

  it('is axe clean in the failed state with exactly one brand primary', async () => {
    const { user, view } = setup({ complete: () => failure(500) });
    await fillValid(user);
    await submit(user);
    await screen.findByTestId('completion-failed');
    expect(view.container.querySelectorAll('[data-variant="primary"]')).toHaveLength(1);
    expect(await axeViolations(view.container)).toEqual([]);
  });
});

describe('T-COMP-5: offline submit is queued and sent once on reconnect (FR-7.3, D3)', () => {
  it('shows the queued banner, sends nothing offline, then flushes exactly once when back online', async () => {
    const { user, completes, setOnline, view } = setup({ online: false });
    await fillValid(user);
    await submit(user);

    await waitFor(() =>
      expect(screen.getByTestId('completion-queued')).toHaveTextContent(
        "Saved — will submit when you're back online.",
      ),
    );
    expect(completes).toHaveLength(0);
    // One banner at a time, and the form is still there.
    expect(screen.getByTestId('completion-offline')).toBeEmptyDOMElement();
    expect(screen.getByTestId('notes')).toHaveValue('Replaced the fan motor');
    expect(await axeViolations(view.container)).toEqual([]);

    setOnline(true);
    expect(await screen.findByTestId('completion-success')).toBeInTheDocument();
    expect(completes).toHaveLength(1);
    expect(screen.queryByTestId('completion-queued')?.textContent).toBe('');
  });

  it('Retry now sends it when the connection is back but no event arrived', async () => {
    const { user, completes } = setup({ online: false });
    await fillValid(user);
    await submit(user);
    await waitFor(() => expect(screen.getByTestId('completion-queued')).not.toBeEmptyDOMElement());
    online = true;
    await user.click(screen.getByTestId('completion-queued-retry'));
    expect(await screen.findByTestId('completion-success')).toBeInTheDocument();
    expect(completes).toHaveLength(1);
  });

  it('a second Submit while queued does not queue a second completion', async () => {
    const { user, completes, setOnline } = setup({ online: false });
    await fillValid(user);
    await submit(user);
    await waitFor(() => expect(screen.getByTestId('completion-queued')).not.toBeEmptyDOMElement());
    await submit(user); // now "Retry submit": still offline
    await waitFor(() => expect(screen.getByTestId('completion-queued')).not.toBeEmptyDOMElement());
    const stored = JSON.parse(window.localStorage.getItem('queue:u1')!);
    expect(stored.items.filter((i: { kind: string }) => i.kind === 'complete')).toHaveLength(1);
    setOnline(true);
    await screen.findByTestId('completion-success');
    expect(completes).toHaveLength(1);
  });

  it('reopening the form finds the queued report and shows it as queued', async () => {
    const a = setup({ online: false });
    await fillValid(a.user);
    await submit(a.user);
    await waitFor(() => expect(screen.getByTestId('completion-queued')).not.toBeEmptyDOMElement());
    a.view.unmount();
    resetLiveQueueForTests();
    setup({ online: false });
    await waitFor(() =>
      expect(screen.getByTestId('completion-queued')).toHaveTextContent(COMPLETION_COPY.queued),
    );
  });
});

describe('T-COMP-7: success copy, then the Inbox; the draft is cleared (FR-7.6, FR-7.2)', () => {
  it('names the asset, clears the draft only after the server confirmed, and leads to the Inbox', async () => {
    let seenDraftAtSend: string | null = null;
    const { user } = setup({
      complete: () => {
        seenDraftAtSend = window.localStorage.getItem(`draft:u1:${WO}`);
        return OK();
      },
    });
    await fillValid(user);
    await submit(user);
    expect(await screen.findByTestId('completion-success')).toHaveTextContent(
      "Logged. This updates RTU-04's record and the system's prediction.",
    );
    // The draft still existed while the request was in flight (never cleared optimistically)...
    expect(seenDraftAtSend).not.toBeNull();
    // ...and is gone once the server confirmed.
    await waitFor(() => expect(window.localStorage.getItem(`draft:u1:${WO}`)).toBeNull());
    expect(await getDraftStore().load('u1', WO)).toBeNull();
    expect(screen.queryByTestId('completion-form')).not.toBeInTheDocument();

    expect(screen.getByTestId('action-primary')).toHaveTextContent('Back to Inbox');
    await user.click(screen.getByTestId('action-primary'));
    expect(replace).toHaveBeenCalledWith('/inbox');
  });

  it('shows a "Job logged" heading above the success sentence and moves focus to it (ux P2)', async () => {
    const { user } = setup();
    await fillValid(user);
    await submit(user);
    const title = await screen.findByTestId('completion-title');
    expect(title).toHaveTextContent('Job logged');
    expect(title.tagName).toBe('H2'); // the top bar owns the page's one h1
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(title.compareDocumentPosition(screen.getByTestId('completion-success'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('keeps the draft when the submit failed', async () => {
    const { user } = setup({ complete: () => failure(500) });
    await fillValid(user);
    await submit(user);
    await screen.findByTestId('completion-failed');
    expect(window.localStorage.getItem(`draft:u1:${WO}`)).not.toBeNull();
  });

  it('announces the success in a live region and is axe clean', async () => {
    const { user, view } = setup();
    await fillValid(user);
    await submit(user);
    const done = await screen.findByTestId('completion-success');
    expect(screen.getByTestId('completion-result')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByTestId('completion-result')).toContainElement(done);
    expect(await axeViolations(view.container)).toEqual([]);
  });
});

describe('T-PHOTO-1 (W): photos are resized, limited to 4 and queued ahead of the completion (FR-7.7)', () => {
  const file = (name = 'p.jpg', type = 'image/jpeg') => new File(['x'], name, { type });

  it('resizes a 4000x3000 photo to 2048x1536 before it is stored or uploaded', async () => {
    const { user, image, store, uploads } = setup();
    await screen.findByTestId('photo-picker');
    await user.upload(screen.getByTestId('photo-input-library'), file());
    await waitFor(() => expect(screen.getByTestId('photo-0')).toBeInTheDocument());
    expect(image.drawn).toEqual([{ w: 2048, h: 1536 }]);
    expect(screen.getByRole('img')).toHaveAttribute('alt', 'Photo 1 of 1, taken for RTU-04');
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0]!.headers.get('content-type')).toMatch(/^multipart\/form-data/);
    expect(uploads[0]!.headers.get('idempotency-key')).toBeTruthy();
    expect(store).toBeDefined();
  });

  it('two files chosen in quick succession are both kept, never one lost to a stale draft', async () => {
    setup();
    await screen.findByTestId('photo-picker');
    const input = screen.getByTestId('photo-input-library');
    fireEvent.change(input, { target: { files: [file('a.jpg')] } });
    fireEvent.change(input, { target: { files: [file('b.jpg')] } });
    await waitFor(() => expect(screen.getByTestId('photo-1')).toBeInTheDocument());
    expect(screen.getByTestId('photo-0')).toBeInTheDocument();
    expect(screen.queryByTestId('photo-2')).not.toBeInTheDocument();
  });

  it('allows at most 4: at the limit the add buttons are replaced by a sentence', async () => {
    const { user } = setup();
    await screen.findByTestId('photo-picker');
    for (let i = 0; i < 4; i++) {
      await user.upload(screen.getByTestId('photo-input-library'), file(`p${i}.jpg`));
      await waitFor(() => expect(screen.getByTestId(`photo-${i}`)).toBeInTheDocument());
    }
    expect(screen.getByTestId('photo-count')).toHaveTextContent(
      '4 of 4 photos. Remove one to add another.',
    );
    expect(screen.queryByTestId('photo-take')).not.toBeInTheDocument();
    expect(screen.queryByTestId('photo-choose')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('photo-0-remove'));
    expect(screen.getByTestId('photo-choose')).toBeEnabled();
  });

  it('refuses a file that is not an image, with a text message and nothing stored', async () => {
    const { uploads } = setup();
    await screen.findByTestId('photo-picker');
    const input = screen.getByTestId('photo-input-camera') as HTMLInputElement;
    // `accept` is a hint only: a PDF can still arrive (share sheet, a browser that ignores it).
    await userEvent.setup({ applyAccept: false }).upload(input, file('a.pdf', 'application/pdf'));
    expect(await screen.findByTestId('photo-error')).toHaveTextContent(COMPLETION_COPY.photo.type);
    expect(screen.queryByTestId('photo-0')).not.toBeInTheDocument();
    expect(uploads).toHaveLength(0);
  });

  it('uploads each photo with its own key, ahead of the completion, which carries the server ids', async () => {
    const { user, completeBodies, uploads, all } = setup({
      online: false,
      photos: (_r, n) => Response.json({ photo_id: `srv-${n}` }),
    });
    await fillValid(user);
    await user.upload(screen.getByTestId('photo-input-library'), file('a.jpg'));
    await waitFor(() => expect(screen.getByTestId('photo-0')).toBeInTheDocument());
    await user.upload(screen.getByTestId('photo-input-library'), file('b.jpg'));
    await waitFor(() => expect(screen.getByTestId('photo-1')).toBeInTheDocument());
    await submit(user);
    await waitFor(() => expect(screen.getByTestId('completion-queued')).not.toBeEmptyDOMElement());
    expect(all).toHaveLength(1); // only the failure-code catalog; nothing sent offline

    online = true;
    act(() => connection.forEach((l) => l(true)));
    await screen.findByTestId('completion-success');
    expect(uploads).toHaveLength(2);
    expect(new Set(uploads.map((r) => r.headers.get('idempotency-key'))).size).toBe(2);
    expect(completeBodies[0]).toMatchObject({ photo_ids: ['srv-1', 'srv-2'] });
    const order = all.map((r) => new URL(r.url).pathname.split('/').pop());
    expect(order.indexOf('complete')).toBeGreaterThan(order.lastIndexOf('photos'));
  });

  it('removing a photo deletes the stored copy and drops its queued upload', async () => {
    const { user, store, uploads } = setup({ online: false });
    await screen.findByTestId('photo-picker');
    await user.upload(screen.getByTestId('photo-input-library'), file());
    await waitFor(() => expect(screen.getByTestId('photo-0')).toBeInTheDocument());
    await user.click(screen.getByTestId('photo-0-remove'));
    expect(screen.queryByTestId('photo-0')).not.toBeInTheDocument();
    await waitFor(() => {
      const q = JSON.parse(window.localStorage.getItem('queue:u1') ?? '{"items":[]}');
      expect(q.items).toHaveLength(0);
    });
    await store.removeAll('u1');
    online = true;
    act(() => connection.forEach((l) => l(true)));
    await new Promise((r) => setTimeout(r, 20));
    expect(uploads).toHaveLength(0);
  });

  it('is axe clean with photos attached', async () => {
    const { user, view } = setup();
    await screen.findByTestId('photo-picker');
    await user.upload(screen.getByTestId('photo-input-library'), file());
    await screen.findByTestId('photo-0');
    expect(await axeViolations(view.container)).toEqual([]);
  });
});

describe('review fixes (FR-7.2, FR-7.3, FR-7.7)', () => {
  const file = (name = 'p.jpg') => new File(['x'], name, { type: 'image/jpeg' });

  it('keeps the photos of a stored draft, validated and capped at 4 (reload restores them)', () => {
    const d = coerceDraft(
      {
        photos: [
          { local_id: 'a' },
          { local_id: 'b', photo_id: 'srv-b' },
          { local_id: '' },
          'junk',
          { local_id: 'c' },
          { local_id: 'd' },
          { local_id: 'e' },
        ],
      },
      'Marco',
    );
    expect(d.photos.map((p) => p.local_id)).toEqual(['a', 'b', 'c', 'd']);
    expect(d.photos[1]).toEqual({ local_id: 'b', photo_id: 'srv-b' });
    expect(coerceDraft({ photos: 'x' }, 'Marco').photos).toEqual([]);
  });

  it('after a reload the photos are still on the form, with previews', async () => {
    const store = createPhotoStore(memoryKv());
    const a = setup({ store });
    await screen.findByTestId('photo-picker');
    await a.user.upload(screen.getByTestId('photo-input-library'), file());
    await screen.findByTestId('photo-0');
    await act(async () => {
      await getDraftStore().flush();
    });
    a.view.unmount();
    resetLiveQueueForTests();
    resetDraftStoreForTests(null);
    setup({ store });
    expect(await screen.findByTestId('photo-0')).toBeInTheDocument();
    expect(await screen.findByRole('img')).toHaveAttribute('src', 'blob:x');
    expect(screen.getByTestId('photo-count')).toHaveTextContent('1 of 4 photos');
  });

  it('Remove and Submit wait while a photo is being prepared (no stale list can bring one back)', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const slow = imageDeps();
    const decode = slow.deps.decode;
    slow.deps.decode = async (f) => (await gate, decode(f));
    const { user } = setup({ image: slow });
    await screen.findByTestId('photo-picker');
    await user.upload(screen.getByTestId('photo-input-library'), file());
    expect(await screen.findByText('Preparing photo…')).toBeInTheDocument();
    expect(screen.getByTestId('action-primary')).toBeDisabled();
    release();
    await screen.findByTestId('photo-0');
    expect(screen.getByTestId('action-primary')).toBeEnabled();
  });

  it('a photo the server refuses for good says so; removing it clears the way to submit', async () => {
    const { user, completes } = setup({
      photos: () => failure(415, 'UNSUPPORTED_MEDIA_TYPE'),
    });
    await fillValid(user);
    await user.upload(screen.getByTestId('photo-input-library'), file());
    await screen.findByTestId('photo-0');
    await submit(user);
    expect(await screen.findByTestId('completion-photo')).toHaveTextContent(
      COMPLETION_COPY.photoRejected,
    );
    expect(completes).toHaveLength(0);
    await user.click(screen.getByTestId('photo-0-remove'));
    await waitFor(() => expect(screen.queryByTestId('completion-photo')).not.toBeInTheDocument());
    await submit(user);
    expect(await screen.findByTestId('completion-success')).toBeInTheDocument();
    expect(completes).toHaveLength(1);
  });

  it('a retry after an expired session that now fails for another reason says "Couldn\'t submit"', async () => {
    const { user } = setup({
      complete: (_r, n) => (n === 1 ? failure(401, 'UNAUTHENTICATED') : failure(500)),
    });
    await fillValid(user);
    await submit(user);
    await waitFor(() => expect(screen.getByTestId('completion-auth')).not.toBeEmptyDOMElement());
    await submit(user); // "Retry submit"
    expect(await screen.findByTestId('completion-failed')).toBeInTheDocument();
    expect(screen.getByTestId('completion-auth')).toBeEmptyDOMElement();
  });

  it('the queue keeps retrying after the form is closed, while the runner is mounted', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0); // backoff of 1 s
    try {
      const { user, completes, leaveForm } = setup({
        runner: true,
        complete: (_r, n) => (n === 1 ? failure(500) : OK()),
      });
      await fillValid(user);
      await submit(user);
      await screen.findByTestId('completion-failed');
      leaveForm();
      await waitFor(() => expect(completes).toHaveLength(2), { timeout: 4000 });
      expect(completes[1]!.headers.get('idempotency-key')).toBe(
        completes[0]!.headers.get('idempotency-key'),
      );
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('one status at a time (ux P2)', () => {
  it('the offline line gives way to the queued banner after an offline Submit', async () => {
    const { user } = setup({ online: false });
    await fillValid(user);
    expect(screen.getByTestId('completion-offline')).toHaveTextContent("You're offline");
    await submit(user);
    await screen.findByTestId('completion-queued');
    expect(screen.getByTestId('completion-offline')).not.toHaveTextContent("You're offline");
  });

  it('the offline line gives way to a photo error', async () => {
    const { user } = setup({ online: false });
    await screen.findByTestId('photo-picker');
    expect(screen.getByTestId('completion-offline')).toHaveTextContent("You're offline");
    await userEvent
      .setup({ applyAccept: false })
      .upload(
        screen.getByTestId('photo-input-library'),
        new File(['x'], 'a.pdf', { type: 'application/pdf' }),
      );
    await screen.findByTestId('photo-error');
    expect(screen.getByTestId('completion-offline')).not.toHaveTextContent("You're offline");
    void user;
  });

  it('"Restored your draft." is a toast, not a banner', async () => {
    window.localStorage.setItem(
      `draft:u1:${WO}`,
      JSON.stringify({
        v: 1,
        userId: 'u1',
        woId: WO,
        updatedAt: 1,
        data: { notes: 'kept', photos: [], parts_used: [] },
      }),
    );
    setup();
    const note = await screen.findByText('Restored your draft.');
    expect(note.closest('[role="status"]')).not.toBeNull();
    expect(screen.queryByTestId('draft-restored')).not.toBeInTheDocument();
  });

  it('locks the form while the saved report waits, so no edit is silently dropped', async () => {
    const { user } = setup({ complete: () => failure(500) });
    await fillValid(user);
    await submit(user);
    await screen.findByTestId('completion-failed');
    expect(screen.getByTestId('notes')).toBeDisabled();
    expect(screen.getByTestId('save-draft')).toBeDisabled();
    expect(screen.getByTestId('completion-resend-note')).toHaveTextContent(COMPLETION_COPY.resend);
    expect(COMPLETION_COPY.resend).not.toMatch(/Already submitted/);
  });

  it('an expired or foreign session can never trap a report: it can be discarded and edited again', async () => {
    const { user } = setup({ complete: () => failure(404, 'NOT_FOUND') });
    await fillValid(user);
    await submit(user);
    await waitFor(() => expect(screen.getByTestId('completion-auth')).not.toBeEmptyDOMElement());
    expect(screen.getByTestId('notes')).toBeDisabled();
    await user.click(screen.getByTestId('completion-discard'));
    await waitFor(() => expect(screen.getByTestId('notes')).toBeEnabled());
    expect(screen.getByTestId('notes')).toHaveValue('Replaced the fan motor');
    expect(screen.getByTestId('completion-auth')).toBeEmptyDOMElement();
  });

  it('a photo that fails to upload while online surfaces as a failure with Retry, not "back online"', async () => {
    const { user } = setup({ photos: () => failure(503, 'UNAVAILABLE') });
    await fillValid(user);
    await user.upload(
      screen.getByTestId('photo-input-library'),
      new File(['x'], 'p.jpg', { type: 'image/jpeg' }),
    );
    await screen.findByTestId('photo-0');
    await submit(user);
    expect(await screen.findByTestId('completion-failed')).toBeInTheDocument();
  });
});
