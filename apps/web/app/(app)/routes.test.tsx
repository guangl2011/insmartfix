import { cleanup, render, screen } from '@testing-library/react';
import { axeViolations } from '@/test/axe';
import Loading from './loading';
import ScreenError from './error';
import AccountPage from './account/page';
import LoginPage from '../login/page';
import RootPage from '../page';
import { IdentityProvider, ShellProvider } from '@/src/shell';

const redirect = vi.fn();
vi.mock('next/navigation', () => ({
  redirect: (to: string) => redirect(to),
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

describe('T-NAV-1: routes resolve', () => {
  it.each([['/account', AccountPage, 'Account']] as const)(
    '%s renders its title and is axe clean',
    async (_route, Page, title) => {
      const { container } = render(
        <ShellProvider>
          <IdentityProvider
            me={{ user_id: 'u', name: 'Marco', role: 'contractor', tenant_id: 't' } as never}
          >
            <Page />
          </IdentityProvider>
        </ShellProvider>,
      );
      expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
      expect(await axeViolations(container)).toEqual([]);
    },
  );

  it('/login renders', async () => {
    const { container } = render(await LoginPage({}));
    expect(screen.getByRole('heading', { level: 1, name: 'InsmartFix' })).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('/login shows the sign-out notice named in the URL, and only known ones', async () => {
    render(await LoginPage({ searchParams: Promise.resolve({ notice: 'not-revoked' }) }));
    expect(screen.getByTestId('login-notice')).toHaveTextContent("couldn't reach the server");
    cleanup();
    render(await LoginPage({ searchParams: Promise.resolve({ notice: '<b>x</b>' }) }));
    expect(screen.queryByTestId('login-notice')).not.toBeInTheDocument();
  });

  it('/ redirects to /inbox', () => {
    RootPage();
    expect(redirect).toHaveBeenCalledWith('/inbox');
  });
});

describe('screen states shared by the authenticated routes', () => {
  it('loading is a skeleton with a polite announcement', async () => {
    const { container } = render(<Loading />);
    expect(screen.getByTestId('skeleton-list')).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('a screen error offers Retry', () => {
    const reset = vi.fn();
    render(<ScreenError error={new Error('x')} reset={reset} />);
    screen.getByRole('button', { name: 'Retry' }).click();
    expect(reset).toHaveBeenCalledOnce();
  });
});
