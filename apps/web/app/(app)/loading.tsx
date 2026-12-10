import { SkeletonList } from '@insmartfix/ui-web';

/** Loading state for every authenticated screen until its own skeleton replaces it. */
export default function Loading() {
  return (
    <>
      <header
        aria-hidden="true"
        className="flex min-h-[56px] items-center border-b border-border bg-surface-2 px-4"
      >
        <span className="block h-5 w-32 animate-pulse rounded-sm bg-surface-1 motion-reduce:animate-none" />
      </header>
      <main className="p-4">
        <SkeletonList label="Loading" count={3} />
      </main>
    </>
  );
}
