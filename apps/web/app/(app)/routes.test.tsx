import { render, screen } from '@testing-library/react';
import { axeViolations } from '@/test/axe';
import Loading from './loading';
import ScreenError from './error';
import InboxPage from './inbox/page';
import AccountPage from './account/page';
import JobPage from './jobs/[id]/page';
import LoginPage from '../login/page';
import RootPage from '../page';

const redirect = vi.fn();
vi.mock('next/navigation', () => ({
  redirect: (to: string) => redirect(to),
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

describe('T-NAV-1: routes resolve', () => {
  it.each([
    ['/inbox', InboxPage, 'Inbox'],
    ['/account', AccountPage, 'Account'],
    ['/jobs/[id]', JobPage, 'Job'],
  ] as const)('%s renders its title and is axe clean', async (_route, Page, title) => {
    const { container } = render(<Page />);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('the inbox empty state uses the design copy (D§6.2)', () => {
    render(<InboxPage />);
    expect(
      screen.getByText(
        "No open offers right now. We'll show new dispatch here the moment it arrives.",
      ),
    ).toBeInTheDocument();
  });

  it('/login renders', async () => {
    const { container } = render(<LoginPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'InsmartFix' })).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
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
