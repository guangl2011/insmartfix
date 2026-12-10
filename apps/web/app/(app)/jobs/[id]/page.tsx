import { redirect } from 'next/navigation';
import { getWorkOrder } from '@/src/data/session';
import { JobFallback, JobView } from '@/src/jobs';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Work-order detail (D§6.3): resolved on the server, so the first paint already has the packet. */
export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return <JobFallback woId={id} reason="gone" />;
  const result = await getWorkOrder(id);
  if (result.kind === 'unauthenticated') redirect('/login');
  if (result.kind === 'gone') return <JobFallback woId={id} reason="gone" />;
  if (result.kind === 'error') return <JobFallback woId={id} reason="error" />;
  return <JobView detail={result.detail} />;
}
