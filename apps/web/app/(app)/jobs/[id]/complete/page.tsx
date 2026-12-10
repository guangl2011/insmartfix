import { redirect } from 'next/navigation';
import { getWorkOrder } from '@/src/data/session';
import { JobFallback } from '@/src/jobs';
import { CompletionScreen } from '@/src/completion';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The completion form (FR-7.1). Resolved on the server so a job the contractor no longer holds
 * says so (no Retry); a job that is not in progress goes back to its detail.
 */
export default async function CompletePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return <JobFallback woId={id} reason="gone" />;
  const result = await getWorkOrder(id);
  if (result.kind === 'unauthenticated') redirect('/login');
  if (result.kind === 'gone') return <JobFallback woId={id} reason="gone" />;
  if (result.kind === 'error') return <JobFallback woId={id} reason="error" />;
  const { dispatch_state } = result.detail;
  if (dispatch_state !== 'ACCEPTED' && dispatch_state !== 'IN_PROGRESS') redirect(`/jobs/${id}`);
  return <CompletionScreen detail={result.detail} />;
}
