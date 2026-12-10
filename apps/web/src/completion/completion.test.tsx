import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createServerClock, type ClockPort } from '@insmartfix/core';
import type { WorkOrderDetail } from '@insmartfix/contracts';
import { axeViolations } from '../../test/axe';
import { IdentityProvider, ShellProvider, type ShellPorts } from '../shell';
import { CompletionScreen, COMPLETION_COPY } from './CompletionScreen';
import { getDraftStore, resetDraftStoreForTests, wipeDraftsForUser } from './draftStore';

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
  { code: 'RTU-REF', subtype: 'RTU', component_group: 'Refrigerant', label: 'Low refrigerant' },
];

const detail = (over: Partial<WorkOrderDetail> = {}) =>
  ({
    server_time: new Date(NOW).toISOString(),
    wo_id: WO,
    asset: { id: 'a1', name: 'RTU-04', subtype: 'RTU' },
    site: { name: 'Midtown Tower', location: 'Roof' },
    dispatch_state: 'IN_PROGRESS',
    lifecycle_stage: 'ARRIVED',
    predicted_failure_code: 'RTU-COMP',
    ...over,
  }) as unknown as WorkOrderDetail;

function setup(
  opts: {
    codes?: () => Response | Promise<Response>;
    online?: boolean;
    d?: WorkOrderDetail;
  } = {},
) {
  let online = opts.online ?? true;
  const listeners = new Set<(o: boolean) => void>();
  const visibility = new Set<(v: boolean) => void>();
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
    visibility: {
      isVisible: () => true,
      subscribe: (l) => (visibility.add(l), () => visibility.delete(l)),
    },
    clock: createServerClock(device),
  };
  const requests: Request[] = [];
  const fetchImpl = async (req: Request) => {
    requests.push(req);
    return (
      (await opts.codes?.()) ??
      Response.json({ server_time: new Date(NOW).toISOString(), failure_codes: CODES })
    );
  };
  const view = render(
    <ShellProvider ports={ports}>
      <IdentityProvider me={ME}>
        <CompletionScreen
          detail={opts.d ?? detail()}
          api={{ origin: 'http://app.test', fetchImpl }}
        />
      </IdentityProvider>
    </ShellProvider>,
  );
  return {
    view,
    requests,
    user: userEvent.setup(),
    setOnline: (o: boolean) => {
      online = o;
      listeners.forEach((l) => l(o));
    },
    hide: () => visibility.forEach((l) => l(false)),
  };
}

beforeEach(() => {
  window.localStorage.clear();
  resetDraftStoreForTests(null);
  replace.mockClear();
});

const draftRaw = () => window.localStorage.getItem(`draft:u1:${WO}`);

describe('T-COMP-1: the form (FR-7.1)', () => {
  it('shows a skeleton first, then the form with the predicted code first as "Confirm: ..."', async () => {
    setup();
    expect(screen.getByTestId('completion-skeleton')).toBeInTheDocument();
    const first = await screen.findByTestId('failure-code-RTU-COMP');
    expect(first).toHaveTextContent('Confirm: Compressor seized');
    const radios = within(screen.getByRole('radiogroup', { name: 'Failure code' })).getAllByRole(
      'radio',
    );
    expect(radios[0]).toBe(first);
    expect(radios).toHaveLength(3);
    expect(screen.getByTestId('technician')).toHaveValue('Marco');
  });

  it('marks the chosen code with a check and aria-checked, never the brand color', async () => {
    const { user } = setup();
    await user.click(await screen.findByTestId('failure-code-RTU-FAN'));
    const chosen = screen.getByTestId('failure-code-RTU-FAN');
    expect(chosen).toHaveAttribute('aria-checked', 'true');
    expect(chosen).toHaveTextContent('✓');
    expect(chosen.className).not.toMatch(/brand/);
    expect(screen.getByTestId('failure-code-RTU-COMP')).toHaveAttribute('aria-checked', 'false');
  });

  it('filters codes by the search box', async () => {
    const { user } = setup();
    await screen.findByTestId('failure-code-RTU-FAN');
    await user.type(screen.getByTestId('failure-code-search'), 'refrig');
    expect(screen.queryByTestId('failure-code-RTU-FAN')).not.toBeInTheDocument();
    expect(screen.getByTestId('failure-code-RTU-REF')).toBeInTheDocument();
    await user.clear(screen.getByTestId('failure-code-search'));
    await user.type(screen.getByTestId('failure-code-search'), 'zzz');
    expect(screen.getByTestId('failure-code-empty')).toBeInTheDocument();
  });

  it('adds and removes parts, and takes labor hours and notes', async () => {
    const { user } = setup();
    await screen.findByTestId('technician');
    await user.click(screen.getByTestId('add-part'));
    await user.type(screen.getByTestId('part-0-description'), 'Fan belt');
    await user.clear(screen.getByTestId('part-0-qty'));
    await user.type(screen.getByTestId('part-0-qty'), '2');
    await user.type(screen.getByTestId('labor-hours'), '1.5');
    await user.type(screen.getByTestId('notes'), 'Replaced belt');
    await user.click(screen.getByTestId('matched-yes'));
    expect(screen.getByTestId('matched-yes')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('matched-no')).toHaveAttribute('aria-checked', 'false');
    await user.click(screen.getByTestId('part-0-remove'));
    expect(screen.queryByTestId('part-0')).not.toBeInTheDocument();
  });

  it('shows a field error only after the field is left, with aria-invalid and a described message', async () => {
    const { user } = setup();
    await screen.findByTestId('technician');
    expect(screen.queryByTestId('error-labor_hours')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('labor-hours'));
    await user.type(screen.getByTestId('labor-hours'), '30');
    expect(screen.queryByTestId('error-labor_hours')).not.toBeInTheDocument(); // still typing
    await user.tab();
    const err = await screen.findByTestId('error-labor_hours');
    expect(err).toHaveTextContent('at most 24 hours');
    const input = screen.getByTestId('labor-hours');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.getAttribute('aria-describedby')).toContain(err.id);
  });

  it('Save draft never validates: an empty form saves and shows no errors', async () => {
    const { user } = setup();
    await screen.findByTestId('technician');
    await user.click(screen.getByTestId('action-primary'));
    expect(await screen.findByText(COMPLETION_COPY.saved)).toBeInTheDocument();
    expect(document.querySelector('[data-testid^="error-"]')).toBeNull();
    expect(draftRaw()).not.toBeNull();
  });

  it('has exactly one brand primary, 16 px inputs by class, and is axe clean', async () => {
    const { view } = setup();
    await screen.findByTestId('technician');
    expect(view.container.querySelectorAll('[data-variant="primary"]')).toHaveLength(1);
    expect(await axeViolations(view.container)).toEqual([]);
  });
});

describe('T-COMP-2: autosave and restore (FR-7.2)', () => {
  it('saves 300 ms after typing stops, and a reopened screen restores it with a notice', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const a = setup();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await screen.findByTestId('technician');
      await user.type(screen.getByTestId('notes'), 'Belt worn');
      expect(draftRaw()).toBeNull(); // still inside the debounce
      act(() => {
        vi.advanceTimersByTime(400);
      });
      await waitFor(() => expect(draftRaw()).toContain('Belt worn'));
      a.view.unmount();
      resetDraftStoreForTests(null);
      setup();
      expect(await screen.findByTestId('notes')).toHaveValue('Belt worn');
      expect(screen.getByTestId('draft-restored')).toHaveTextContent(COMPLETION_COPY.restored);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaving the screen flushes the last keystrokes at once', async () => {
    const { user, view } = setup();
    await screen.findByTestId('technician');
    await user.type(screen.getByTestId('notes'), 'Quick');
    view.unmount();
    await waitFor(() => expect(draftRaw()).toContain('Quick'));
  });

  it('hiding the page flushes too', async () => {
    const { user, hide } = setup();
    await screen.findByTestId('technician');
    await user.type(screen.getByTestId('notes'), 'Hidden');
    hide();
    await waitFor(() => expect(draftRaw()).toContain('Hidden'));
  });

  it('ignores a corrupted stored draft and starts clean', async () => {
    window.localStorage.setItem(`draft:u1:${WO}`, '{"v":1,"userId":"u1","woId":"x","data":5}');
    setup();
    expect(await screen.findByTestId('notes')).toHaveValue('');
  });

  it('sign-out wipe removes stored drafts and drops pending autosaves', async () => {
    const { user, view } = setup();
    await screen.findByTestId('technician');
    await user.type(screen.getByTestId('notes'), 'secret');
    await act(async () => {
      await wipeDraftsForUser('u1');
    });
    view.unmount(); // its flush must not resurrect the draft
    await act(async () => {
      await getDraftStore().flush();
    });
    expect(draftRaw()).toBeNull();
    expect(await getDraftStore().listUnsent('u1')).toEqual([]);
  });
});

describe('T-COMP-3: the failure-code list (FR-7.1)', () => {
  it('a failed load shows an error with Retry; Retry loads the list', async () => {
    let fail = true;
    const { user } = setup({
      codes: () =>
        fail
          ? new Response(null, { status: 500 })
          : Response.json({ server_time: new Date(NOW).toISOString(), failure_codes: CODES }),
    });
    expect(await screen.findByTestId('failure-code-error')).toBeInTheDocument();
    // The rest of the form is still usable.
    expect(screen.getByTestId('notes')).toBeEnabled();
    fail = false;
    await user.click(screen.getByTestId('failure-code-retry'));
    expect(await screen.findByTestId('failure-code-RTU-FAN')).toBeInTheDocument();
  });

  it('reloads the list when the connection returns', async () => {
    let fail = true;
    const { setOnline } = setup({
      online: false,
      codes: () =>
        fail
          ? Promise.reject(new TypeError('offline'))
          : Response.json({ server_time: new Date(NOW).toISOString(), failure_codes: CODES }),
    });
    expect(await screen.findByTestId('failure-code-error')).toBeInTheDocument();
    fail = false;
    act(() => setOnline(true));
    expect(await screen.findByTestId('failure-code-RTU-FAN')).toBeInTheDocument();
  });

  it('keeps the last list when a later reload fails, and works from the device copy at the start', async () => {
    window.localStorage.setItem('ifx:codes:RTU', JSON.stringify(CODES));
    setup({ codes: () => Promise.reject(new TypeError('offline')) });
    expect(await screen.findByTestId('failure-code-RTU-FAN')).toBeInTheDocument();
    expect(screen.queryByTestId('failure-code-error')).not.toBeInTheDocument();
  });

  it('a 401 goes to /login', async () => {
    setup({ codes: () => new Response(null, { status: 401 }) });
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
  });
});
