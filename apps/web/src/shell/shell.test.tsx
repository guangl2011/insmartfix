import { act, render, screen } from '@testing-library/react';
import { axeViolations } from '../../test/axe';
import { createServerClock, systemClock } from '@insmartfix/core';
import type { ConnectivityPort, VisibilityPort } from '@insmartfix/core';
import { AppShell } from './AppShell';
import { BottomNav } from './BottomNav';
import { isActive, NAV_ITEMS, VOICE_STUB_LABEL } from './nav';
import { OFFLINE_MESSAGE, OfflineBanner } from './OfflineBanner';
import { ShellProvider, useOnline, useVisible, type ShellPorts } from './ShellProvider';
import { TopBar } from './TopBar';

let pathname = '/inbox';
vi.mock('next/navigation', () => ({ usePathname: () => pathname, useRouter: () => ({}) }));

function fakePorts(online = true) {
  const online$ = new Set<(o: boolean) => void>();
  const visible$ = new Set<(v: boolean) => void>();
  let isOnline = online;
  let isVisible = true;
  const connectivity: ConnectivityPort = {
    isOnline: () => isOnline,
    subscribe: (l) => {
      online$.add(l);
      return () => online$.delete(l);
    },
  };
  const visibility: VisibilityPort = {
    isVisible: () => isVisible,
    subscribe: (l) => {
      visible$.add(l);
      return () => visible$.delete(l);
    },
  };
  const ports: ShellPorts = { connectivity, visibility, clock: createServerClock(systemClock()) };
  return {
    ports,
    setOnline(next: boolean) {
      isOnline = next;
      act(() => online$.forEach((l) => l(next)));
    },
    setVisible(next: boolean) {
      isVisible = next;
      act(() => visible$.forEach((l) => l(next)));
    },
  };
}

beforeEach(() => {
  pathname = '/inbox';
});

describe('T-NAV-1: bottom nav (FR-9.1)', () => {
  const renderNav = () => {
    const f = fakePorts();
    return render(
      <ShellProvider ports={f.ports}>
        <BottomNav />
      </ShellProvider>,
    );
  };

  it('has Inbox and Account links plus a disabled Voice intake stub', () => {
    renderNav();
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(NAV_ITEMS.map((i) => i.label)).toEqual(['Inbox', 'Account']);
    expect(screen.getByRole('link', { name: 'Inbox' })).toHaveAttribute('href', '/inbox');
    expect(screen.getByRole('link', { name: 'Account' })).toHaveAttribute('href', '/account');
    const voice = screen.getByRole('button', { name: new RegExp(VOICE_STUB_LABEL) });
    expect(voice).toBeDisabled();
    expect(nav.querySelectorAll('a, button')).toHaveLength(3);
  });

  it('marks only the current item, with aria-current and the brand border', () => {
    renderNav();
    expect(screen.getByRole('link', { name: 'Inbox' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Inbox' })).toHaveClass('border-brand');
    expect(screen.getByRole('link', { name: 'Account' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: 'Account' })).not.toHaveClass('border-brand');
    expect(document.querySelectorAll('.border-brand')).toHaveLength(1);
  });

  it('WCAG 1.4.1: the current item has a non-color cue (underline) and the others do not', () => {
    renderNav();
    expect(screen.getByRole('link', { name: 'Inbox' })).toHaveClass('underline');
    expect(screen.getByRole('link', { name: 'Account' })).not.toHaveClass('underline');
  });

  it('steps aside on the job detail so the sticky action bar owns the bottom edge (FR-3.7)', () => {
    pathname = '/jobs/abc';
    const { container } = renderNav();
    expect(container.querySelector('nav')).toBeNull();
    expect(screen.queryByTestId('nav-voice')).not.toBeInTheDocument();
  });

  it('keeps Inbox current on a job detail and Account current on /account', () => {
    expect(isActive('/inbox', '/jobs/abc')).toBe(true);
    expect(isActive('/account', '/jobs/abc')).toBe(false);
    pathname = '/account';
    renderNav();
    expect(screen.getByRole('link', { name: 'Account' })).toHaveAttribute('aria-current', 'page');
  });

  it('T-ERGO-1: every item is a >= 44 px target', () => {
    renderNav();
    for (const el of screen.getByRole('navigation').querySelectorAll('a, button'))
      expect(el.className).toMatch(/min-h-button/);
  });

  it('T-A11Y-1: axe finds no serious or critical violation', async () => {
    const { container } = renderNav();
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe('TopBar', () => {
  it('renders the title as the single h1 with leading and trailing slots', () => {
    render(<TopBar title="Inbox" leading={<a href="/x">Back</a>} trailing={<span>End</span>} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Inbox' })).toBeInTheDocument();
    expect(screen.getByText('Back')).toBeInTheDocument();
    expect(screen.getByText('End')).toBeInTheDocument();
  });
});

describe('offline banner (FR-2.7)', () => {
  it('keeps the live region mounted and swaps only the message', () => {
    const f = fakePorts(true);
    render(
      <ShellProvider ports={f.ports}>
        <OfflineBanner />
      </ShellProvider>,
    );
    const region = screen.getByRole('status');
    expect(region).toBeEmptyDOMElement();
    f.setOnline(false);
    expect(screen.getByRole('status')).toBe(region); // same node: not remounted
    expect(region).toHaveTextContent(OFFLINE_MESSAGE);
    f.setOnline(true);
    expect(region).toBeEmptyDOMElement();
  });

  it('starts offline when the device is offline', () => {
    const f = fakePorts(false);
    render(
      <ShellProvider ports={f.ports}>
        <OfflineBanner />
      </ShellProvider>,
    );
    expect(screen.getByTestId('offline-banner')).toHaveTextContent(OFFLINE_MESSAGE);
  });
});

describe('ports hooks', () => {
  it('useOnline and useVisible follow the ports', () => {
    const f = fakePorts(true);
    function Probe() {
      return (
        <p data-testid="p">
          {String(useOnline())}/{String(useVisible())}
        </p>
      );
    }
    render(
      <ShellProvider ports={f.ports}>
        <Probe />
      </ShellProvider>,
    );
    expect(screen.getByTestId('p')).toHaveTextContent('true/true');
    f.setOnline(false);
    f.setVisible(false);
    expect(screen.getByTestId('p')).toHaveTextContent('false/false');
  });

  it('throws outside the provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<OfflineBanner />)).toThrow(/ShellProvider/);
    spy.mockRestore();
  });
});

describe('AppShell', () => {
  it('offers a skip link to the content region', () => {
    render(
      <AppShell>
        <main>content</main>
      </AppShell>,
    );
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveAttribute('href', '#content');
    expect(document.getElementById('content')).toContainElement(screen.getByText('content'));
  });

  it('frames children between the offline banner and the nav, with axe clean', async () => {
    const { container } = render(
      <AppShell>
        <TopBar title="Inbox" />
        <main>content</main>
      </AppShell>,
    );
    expect(screen.getByText('content')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });
});
