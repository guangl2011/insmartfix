import { render, screen } from '@testing-library/react';
import AppLayout from './layout';

const getMe = vi.fn();
vi.mock('@/src/data/session', () => ({ getMe: () => getMe() }));
const redirect = vi.fn((to: string) => {
  throw new Error(`NEXT_REDIRECT ${to}`);
});
vi.mock('next/navigation', () => ({
  redirect: (to: string) => redirect(to),
  usePathname: () => '/inbox',
  useRouter: () => ({ refresh: vi.fn() }),
}));

const me = { user_id: 'u', name: 'Marco Rossi', role: 'contractor', tenant_id: 't' };

describe('(app) layout', () => {
  it('renders the shell around the page for a signed-in user', async () => {
    getMe.mockResolvedValue({ kind: 'ok', me });
    render(await AppLayout({ children: <p>page</p> }));
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
  });

  it('sends a signed-out visitor to /login', async () => {
    getMe.mockResolvedValue({ kind: 'unauthenticated' });
    await expect(AppLayout({ children: <p>page</p> })).rejects.toThrow('NEXT_REDIRECT /login');
  });

  it('shows an error with Retry, keeping the nav, when /me fails', async () => {
    getMe.mockResolvedValue({ kind: 'error' });
    render(await AppLayout({ children: <p>page</p> }));
    expect(screen.getByTestId('session-error')).toHaveTextContent("Couldn't load your account");
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toContainElement(screen.getByTestId('session-error'));
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByText('page')).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
  });
});
