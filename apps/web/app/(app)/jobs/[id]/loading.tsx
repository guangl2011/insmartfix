import { Skeleton } from '@insmartfix/ui-web';

/** Skeleton of the header, the summary and the packet (D§6.3, T-WO-6): never a spinner. */
export default function JobLoading() {
  return (
    <>
      <header
        aria-hidden="true"
        className="flex min-h-[56px] items-center border-b border-border bg-surface-2 px-4"
      >
        <span className="block h-5 w-32 animate-pulse rounded-sm bg-surface-1 motion-reduce:animate-none" />
      </header>
      <main data-testid="detail-skeleton" className="flex flex-col gap-4 p-4">
        <p role="status" className="sr-only">
          Loading this job
        </p>
        <Skeleton lines={4} />
        <Skeleton lines={5} />
        <Skeleton lines={6} />
      </main>
    </>
  );
}
