import { render, screen } from '@testing-library/react';
import JobPage from './page';
import JobLoading from './loading';
import JobError from './error';

const getWorkOrder = vi.fn();
vi.mock('@/src/data/session', () => ({ getWorkOrder: (id: string) => getWorkOrder(id) }));
const redirect = vi.fn((to: string) => {
  throw new Error(`NEXT_REDIRECT ${to}`);
});
const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  redirect: (to: string) => redirect(to),
  useRouter: () => router,
  useParams: () => ({ id: '00000000-0000-4000-8000-000000000500' }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));
vi.mock('@/src/jobs', async (orig) => {
  const mod = await orig<typeof import('@/src/jobs')>();
  return {
    ...mod,
    JobView: ({ detail }: { detail: { wo_id: string } }) => (
      <p data-testid="view">{detail.wo_id}</p>
    ),
    JobFallback: ({ reason, woId }: { reason: string; woId: string }) => (
      <p data-testid="fallback">
        {reason}:{woId}
      </p>
    ),
  };
});

const ID = '00000000-0000-4000-8000-000000000500';
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe('/jobs/[id] page', () => {
  it('renders the detail for a job the contractor can see', async () => {
    getWorkOrder.mockResolvedValue({ kind: 'ok', detail: { wo_id: ID } });
    render(await JobPage(params(ID)));
    expect(screen.getByTestId('view')).toHaveTextContent(ID);
    expect(getWorkOrder).toHaveBeenCalledWith(ID);
  });

  it('sends a bad session to /login', async () => {
    getWorkOrder.mockResolvedValue({ kind: 'unauthenticated' });
    await expect(JobPage(params(ID))).rejects.toThrow('NEXT_REDIRECT /login');
  });

  it('a 403/404 and a malformed id both say the job is gone, without calling the API for the latter', async () => {
    getWorkOrder.mockClear();
    getWorkOrder.mockResolvedValue({ kind: 'gone' });
    render(await JobPage(params(ID)));
    expect(screen.getByTestId('fallback')).toHaveTextContent(`gone:${ID}`);
    getWorkOrder.mockClear();
    render(await JobPage(params('../../etc')));
    expect(getWorkOrder).not.toHaveBeenCalled();
  });

  it('a load failure falls back to the last packet or Retry', async () => {
    getWorkOrder.mockResolvedValue({ kind: 'error' });
    render(await JobPage(params(ID)));
    expect(screen.getByTestId('fallback')).toHaveTextContent(`error:${ID}`);
  });

  it('T-WO-6: loading is skeleton cards for the header, summary and packet', () => {
    const { container } = render(<JobLoading />);
    expect(container.querySelectorAll('[data-testid="skeleton"]')).toHaveLength(3);
    expect(screen.getByRole('status')).toHaveTextContent('Loading this job');
    expect(screen.getByTestId('detail-back')).toHaveAttribute('href', '/inbox');
    expect(container.querySelector('.animate-spin, [role="progressbar"]')).toBeNull();
  });

  it('the error boundary hands the failed job to the fallback with its own reset', () => {
    render(<JobError error={new Error('x')} reset={() => {}} />);
    expect(screen.getByTestId('fallback')).toHaveTextContent(`error:${ID}`);
  });
});
