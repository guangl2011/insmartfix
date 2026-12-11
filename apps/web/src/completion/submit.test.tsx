import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createServerClock,
  type ClockPort,
  type CompletionReport,
  type QueueTransport,
} from '@insmartfix/core';
import type { WorkOrderDetail } from '@insmartfix/contracts';
import { createLocalStorage, type ImageCodec, type PhotoStore } from '../adapters';
import { QueueProvider } from '../queue';
import { IdentityProvider, ShellProvider, type ShellPorts } from '../shell';
import { CompletionScreen, COMPLETION_COPY } from './CompletionScreen';
import { resetDraftStoreForTests } from './draftStore';
import { PHOTO_COPY } from './usePhotos';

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

const jpeg = () => new Blob([new Uint8Array(10)], { type: 'image/jpeg' });
const codec: ImageCodec = {
  size: async () => ({ width: 4000, height: 3000 }),
  toJpeg: async () => jpeg(),
};

function memoryPhotos(): PhotoStore & { map: Map<string, Blob> } {
  const map = new Map<string, Blob>();
  const k = (u: string, w: string, l: string) => `${u}:${w}:${l}`;
  return {
    map,
    put: async (u, w, l, b) => void map.set(k(u, w, l), b),
    get: async (u, w, l) => map.get(k(u, w, l)) ?? null,
    remove: async (u, w, l) => void map.delete(k(u, w, l)),
    removeJob: async (u, w) => {
      for (const key of [...map.keys()]) if (key.startsWith(`${u}:${w}:`)) map.delete(key);
    },
    removeAll: async () => map.clear(),
  };
}

type CompleteReq = { woId: string; body: CompletionReport; idempotencyKey: string };

function setup(
  opts: {
    online?: boolean;
    complete?: (req: CompleteReq, n: number) => Promise<unknown> | unknown;
    upload?: (n: number) => Promise<unknown> | unknown;
  } = {},
) {
  let online = opts.online ?? true;
  const listeners = new Set<(o: boolean) => void>();
  const device: ClockPort = {
    now: () => NOW,
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
  };
  const ports: ShellPorts = {
    connectivity: {
      isOnline: () => online,
      subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
    },
    visibility: { isVisible: () => true, subscribe: () => () => {} },
    clock: createServerClock(device),
  };
  const completes: CompleteReq[] = [];
  const uploads: { woId: string; localId: string; idempotencyKey: string }[] = [];
  const transport: QueueTransport = {
    uploadPhoto: async (req) => {
      uploads.push(req);
      const r = await opts.upload?.(uploads.length);
      return (r as { photo_id: string } | undefined) ?? { photo_id: `ph-${uploads.length}` };
    },
    complete: async (req) => {
      completes.push(req);
      const r = await opts.complete?.(req, completes.length);
      return (r as never) ?? { calibration_label: 'ok', record_updated: true };
    },
  };
  const photos = memoryPhotos();
  const view = render(
    <ShellProvider ports={ports}>
      <IdentityProvider me={ME}>
        <QueueProvider
          deps={{
            storage: createLocalStorage(),
            photos,
            transport,
            api: {
              origin: 'http://app.test',
              fetchImpl: async () =>
                Response.json({ server_time: new Date(NOW).toISOString(), failure_codes: CODES }),
            },
          }}
        >
          <CompletionScreen
            detail={detail}
            codec={codec}
            api={{
              origin: 'http://app.test',
              fetchImpl: async () =>
                Response.json({ server_time: new Date(NOW).toISOString(), failure_codes: CODES }),
            }}
          />
        </QueueProvider>
      </IdentityProvider>
    </ShellProvider>,
  );
  return {
    view,
    completes,
    uploads,
    photos,
    user: userEvent.setup(),
    setOnline: (o: boolean) => {
      online = o;
      listeners.forEach((l) => l(o));
    },
  };
}

const httpErr = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

async function fillValid(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByTestId('failure-code-RTU-FAN'));
  await user.click(screen.getByTestId('matched-yes'));
  await user.type(screen.getByTestId('labor-hours'), '1.5');
}

beforeEach(() => {
  window.localStorage.clear();
  resetDraftStoreForTests(null);
  replace.mockClear();
  URL.createObjectURL = vi.fn(() => 'blob:thumb');
  URL.revokeObjectURL = vi.fn();
});

const draftRaw = () => window.localStorage.getItem(`draft:u1:${WO}`);

describe('Submit validates everything (FR-7.1, FR-7.3)', () => {
  it('an empty Submit shows every error, moves focus to the first, queues nothing', async () => {
    const { user, completes } = setup();
    await screen.findByTestId('failure-code-RTU-FAN');
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByText('Fix 3 fields below.')).toBeInTheDocument();
    expect(screen.getByTestId('error-failure_code')).toBeInTheDocument();
    expect(screen.getByTestId('error-actual_fault_matched')).toBeInTheDocument();
    expect(screen.getByTestId('error-labor_hours')).toBeInTheDocument();
    await waitFor(() =>
      expect(document.activeElement?.closest('[role="radiogroup"]')).toBeInTheDocument(),
    );
    expect(completes).toHaveLength(0);
  });
});

describe('T-COMP-7: success (FR-7.6)', () => {
  it('sends the report, shows the success copy, clears the draft, and goes to the inbox', async () => {
    const { user, completes } = setup();
    await fillValid(user);
    await user.type(screen.getByTestId('notes'), 'Replaced the belt');
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByTestId('complete-success')).toHaveTextContent(
      "Logged. This updates RTU-04's record and the system's prediction.",
    );
    expect(screen.getByText('Job logged')).toBeInTheDocument();
    expect(completes).toHaveLength(1);
    expect(completes[0]!.body).toEqual({
      failure_code: 'RTU-FAN',
      actual_fault_matched: true,
      parts_used: [],
      labor_hours: 1.5,
      notes: 'Replaced the belt',
      technician_id: 'Marco',
      photo_ids: [],
    });
    await waitFor(() => expect(draftRaw()).toBeNull());
    await user.click(screen.getByTestId('action-primary'));
    expect(replace).toHaveBeenCalledWith('/inbox');
  });

  it('the body carries no identity beyond the contractor-typed technician text', async () => {
    const { user, completes } = setup();
    await fillValid(user);
    await user.click(screen.getByTestId('action-primary'));
    await screen.findByTestId('complete-success');
    expect(Object.keys(completes[0]!.body).sort()).toEqual([
      'actual_fault_matched',
      'failure_code',
      'labor_hours',
      'parts_used',
      'photo_ids',
      'technician_id',
    ]);
  });
});

describe('T-COMP-4: a failed submit keeps the data and retries with the same key (FR-7.3)', () => {
  it.each([
    ['a 500', () => httpErr(500)],
    ['a timeout (no status)', () => new TypeError('timeout')],
  ])('%s: message and Retry, the form and bar stay mounted, then it succeeds', async (_n, err) => {
    const { user, completes } = setup({
      complete: (_r, n) => {
        if (n === 1) throw err();
        return undefined;
      },
    });
    await fillValid(user);
    await user.type(screen.getByTestId('notes'), 'kept');
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByTestId('complete-failed')).toHaveTextContent(COMPLETION_COPY.failed);
    // Form and Submit bar stay mounted with the entries intact; Submit is now the retry.
    expect(screen.getByTestId('completion-form')).toBeInTheDocument();
    expect(screen.getByTestId('notes')).toHaveValue('kept');
    expect(screen.getByTestId('action-primary')).toHaveAccessibleName('Retry submit');
    expect(screen.getByTestId('complete-resend-note')).toBeInTheDocument();
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByTestId('complete-success')).toBeInTheDocument();
    expect(completes).toHaveLength(2);
    expect(completes[1]!.idempotencyKey).toBe(completes[0]!.idempotencyKey);
    expect(completes[1]!.body).toEqual(completes[0]!.body);
  });

  it('the in-banner Retry works too, and a rejected 4xx stays failed until retried', async () => {
    const { user, completes } = setup({
      complete: (_r, n) => {
        if (n === 1) throw httpErr(422);
        return undefined;
      },
    });
    await fillValid(user);
    await user.click(screen.getByTestId('action-primary'));
    const failed = await screen.findByTestId('complete-failed');
    await user.click(within(failed).getByRole('button', { name: /retry/i }));
    expect(await screen.findByTestId('complete-success')).toBeInTheDocument();
    expect(completes[1]!.idempotencyKey).toBe(completes[0]!.idempotencyKey);
  });

  it('a 401 keeps the report and asks to sign in; the Submit bar stays', async () => {
    const { user } = setup({
      complete: () => {
        throw httpErr(401);
      },
    });
    await fillValid(user);
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByTestId('complete-auth')).toHaveTextContent(
      COMPLETION_COPY.authRequired,
    );
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    expect(screen.getByTestId('action-primary')).toBeInTheDocument();
    expect(window.localStorage.getItem('queue:u1')).toContain('complete');
  });
});

describe('T-COMP-5: the offline queue (FR-7.3)', () => {
  it('queues offline with a banner, sends once when the connection returns', async () => {
    const { user, completes, setOnline } = setup({ online: false });
    await fillValid(user);
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByTestId('complete-queued')).toHaveTextContent(COMPLETION_COPY.queued);
    expect(completes).toHaveLength(0);
    expect(screen.getByTestId('completion-form')).toBeInTheDocument();
    expect(window.localStorage.getItem('queue:u1')).toContain(WO);
    act(() => setOnline(true));
    expect(await screen.findByTestId('complete-success')).toBeInTheDocument();
    expect(completes).toHaveLength(1);
  });

  it('a second Submit while queued reuses the one item and its key (no duplicate)', async () => {
    const { user, completes, setOnline } = setup({ online: false });
    await fillValid(user);
    await user.click(screen.getByTestId('action-primary'));
    await screen.findByTestId('complete-queued');
    await user.click(screen.getByTestId('action-primary')); // Submit is the retry now
    await user.click(screen.getByTestId('action-primary'));
    const queue = JSON.parse(window.localStorage.getItem('queue:u1')!) as {
      items: { kind: string }[];
    };
    expect(queue.items.filter((i) => i.kind === 'complete')).toHaveLength(1);
    act(() => setOnline(true));
    await screen.findByTestId('complete-success');
    expect(completes).toHaveLength(1);
  });

  it('a queued report survives a reload and is sent when the screen opens online', async () => {
    const first = setup({ online: false });
    await fillValid(first.user);
    await first.user.click(screen.getByTestId('action-primary'));
    await screen.findByTestId('complete-queued');
    first.view.unmount();
    resetDraftStoreForTests(null);
    const again = setup({ online: true });
    expect(await screen.findByTestId('complete-success')).toBeInTheDocument();
    expect(again.completes).toHaveLength(1);
  });
});

describe('T-PHOTO-1: photos (FR-7.7)', () => {
  const pick = (name = 'a.jpg', type = 'image/jpeg') =>
    fireEvent.change(screen.getByTestId('photo-library-input'), {
      target: { files: [new File([new Uint8Array(5)], name, { type })] },
    });

  it('adds up to four, stores them, and disables the picker at the limit', async () => {
    const { photos } = setup();
    await screen.findByTestId('photo-picker');
    for (let i = 0; i < 4; i++) {
      pick();
      await waitFor(() =>
        expect(screen.getByTestId('photo-count')).toHaveTextContent(`${i + 1} of 4`),
      );
    }
    expect(photos.map.size).toBe(4);
    expect(screen.getByTestId('photo-camera')).toBeDisabled();
    expect(screen.getByTestId('photo-library')).toBeDisabled();
    expect(screen.getByTestId('photo-full')).toBeInTheDocument();
  });

  it('refuses a file that is not an image, and says so', async () => {
    setup();
    await screen.findByTestId('photo-picker');
    pick('x.pdf', 'application/pdf');
    expect(await screen.findByTestId('photo-error')).toHaveTextContent(PHOTO_COPY.not_image);
    expect(screen.getByTestId('photo-count')).toHaveTextContent('0 of 4');
  });

  it('uploads photos ahead of the completion and sends their server ids in order', async () => {
    const { user, completes, uploads, photos } = setup();
    await fillValid(user);
    pick();
    await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('1 of 4'));
    pick();
    await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('2 of 4'));
    await user.click(screen.getByTestId('action-primary'));
    await screen.findByTestId('complete-success');
    expect(uploads).toHaveLength(2);
    expect(completes[0]!.body.photo_ids).toEqual(['ph-1', 'ph-2']);
    // The stored files go once the completion is confirmed.
    await waitFor(() => expect(photos.map.size).toBe(0));
  });

  it('removing a photo deletes its file and its queued upload', async () => {
    const { user, photos } = setup({ online: false });
    await screen.findByTestId('photo-picker');
    pick();
    await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('1 of 4'));
    await user.click(await screen.findByTestId('photo-0-remove'));
    await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('0 of 4'));
    expect(photos.map.size).toBe(0);
    await waitFor(() => {
      const q = JSON.parse(window.localStorage.getItem('queue:u1') ?? '{"items":[]}') as {
        items: unknown[];
      };
      expect(q.items).toHaveLength(0);
    });
  });
});
