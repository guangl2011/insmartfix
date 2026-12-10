import { render, screen } from '@testing-library/react';
import InboxPage from './page';
import InboxLoading from './loading';

const getSchedule = vi.fn();
vi.mock('@/src/data/session', () => ({ getSchedule: () => getSchedule() }));
const redirect = vi.fn((to: string) => {
  throw new Error(`NEXT_REDIRECT ${to}`);
});
const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  redirect: (to: string) => redirect(to),
  useRouter: () => ({ refresh }),
  usePathname: () => '/inbox',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const schedule = {
  server_time: new Date().toISOString(),
  offers: [],
  active: [],
  voice_bookings: [],
};
const wrap = async () => {
  const { ShellProvider } = await import('@/src/shell');
  return ShellProvider;
};

describe('Inbox page states (D§10)', () => {
  it('renders the inbox for a signed-in contractor', async () => {
    getSchedule.mockResolvedValue({ kind: 'ok', schedule });
    const Shell = await wrap();
    render(<Shell>{await InboxPage()}</Shell>);
    expect(screen.getByRole('heading', { level: 1, name: 'Inbox' })).toBeInTheDocument();
    expect(screen.getByTestId('empty-offers')).toBeInTheDocument();
  });

  it('T-AUTH-1: sends a bad session to /login', async () => {
    getSchedule.mockResolvedValue({ kind: 'unauthenticated' });
    await expect(InboxPage()).rejects.toThrow('NEXT_REDIRECT /login');
  });

  it('shows "Couldn\'t load your jobs" with Retry on a load failure', async () => {
    getSchedule.mockResolvedValue({ kind: 'error' });
    render(await InboxPage());
    expect(screen.getByTestId('inbox-error')).toHaveTextContent("Couldn't load your jobs");
    screen.getByRole('button', { name: 'Retry' }).click();
    expect(refresh).toHaveBeenCalled();
  });

  it('T-INBOX-7: loading is skeleton cards with an announcement, and no spinner', () => {
    const { container } = render(<InboxLoading />);
    expect(screen.getByTestId('skeleton-list')).toHaveTextContent('Loading your jobs');
    expect(container.querySelectorAll('[data-testid="skeleton"]')).toHaveLength(3);
    expect(container.querySelector('.animate-spin, [role="progressbar"]')).toBeNull();
  });
});
