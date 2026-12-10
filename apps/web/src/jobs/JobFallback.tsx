'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import type { WorkOrderDetail } from '@insmartfix/contracts';
import { EmptyState, ErrorState, SkeletonList } from '@insmartfix/ui-web';
import { createLocalStorage } from '../adapters';
import { TopBar, useMe } from '../shell';
import { readCachedDetail } from './cache';
import { BackLink } from './BackLink';
import { DETAIL_COPY, JobView } from './JobView';

export interface JobFallbackProps {
  woId: string;
  /** `gone`: 403/404, not (or no longer) this contractor's job. `error`: the load failed. */
  reason: 'gone' | 'error';
  /** Retry hook for an error boundary (`reset`); default re-runs the server render. */
  onRetry?: () => void;
}

/**
 * The detail screen's non-happy paths (FR-3.8, T-WO-6). A failed load shows the last packet this
 * device holds for the job with an error and Retry (the offline read), or "Couldn't load this job"
 * with Retry when there is none; a job that is gone says so and links back to the inbox.
 */
export function JobFallback({ woId, reason, onRetry }: JobFallbackProps) {
  const router = useRouter();
  const me = useMe();
  const storage = useMemo(() => createLocalStorage(), []);
  const [cached, setCached] = useState<WorkOrderDetail | null | undefined>(undefined);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (reason !== 'error') return;
    let live = true;
    void readCachedDetail(storage, me.user_id, woId).then((d) => {
      if (live) setCached(d);
    });
    return () => {
      live = false;
    };
  }, [reason, storage, me.user_id, woId]);

  const retry = onRetry ?? (() => start(() => router.refresh()));

  if (reason === 'gone')
    return (
      <>
        <TopBar title="Work order" leading={<BackLink />} />
        <main className="flex flex-col gap-4 p-4">
          <EmptyState
            data-testid="detail-gone"
            message={DETAIL_COPY.gone}
            action={
              <Link
                href="/inbox"
                className="inline-flex min-h-button items-center text-body-strong text-brand-text"
              >
                Go to inbox
              </Link>
            }
          />
        </main>
      </>
    );

  if (cached === undefined)
    return (
      <>
        <TopBar title="Work order" leading={<BackLink />} />
        <main className="p-4">
          <SkeletonList label="Loading this job" count={2} />
        </main>
      </>
    );

  if (cached) return <JobView detail={cached} stale="error" />;

  return (
    <>
      <TopBar title="Work order" leading={<BackLink />} />
      <main className="p-4">
        <ErrorState
          data-testid="detail-error"
          message={DETAIL_COPY.loadFailed}
          retrying={pending}
          onRetry={retry}
        />
      </main>
    </>
  );
}
