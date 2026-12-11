import { Skeleton } from '@insmartfix/ui-web';
import { BackLink } from '@/src/jobs/BackLink';
import { TopBar } from '@/src/shell';

/** Skeleton of the header, the summary and the packet (D§6.3, T-WO-6): never a spinner. */
export default function JobLoading() {
  return (
    <>
      <TopBar title="Complete job" leading={<BackLink />} />
      <main data-testid="detail-skeleton" className="flex flex-col gap-4 p-4">
        <p role="status" className="sr-only">
          Loading the form
        </p>
        <Skeleton lines={4} />
        <Skeleton lines={5} />
        <Skeleton lines={6} />
      </main>
    </>
  );
}
