'use client';
import { useParams } from 'next/navigation';
import { JobFallback } from '@/src/jobs';

/**
 * A client-side navigation to a job failed (no signal, or the server errored): show the last packet
 * this device holds, or Retry (FR-3.8).
 */
export default function JobError({ reset }: { error: Error; reset: () => void }) {
  const { id } = useParams<{ id: string }>();
  return <JobFallback woId={id} reason="error" onRetry={reset} />;
}
