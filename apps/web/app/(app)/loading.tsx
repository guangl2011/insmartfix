import { SkeletonList } from '@insmartfix/ui-web';

/** Loading state for every authenticated screen until its own skeleton replaces it. */
export default function Loading() {
  return (
    <main className="p-4">
      <SkeletonList label="Loading" count={3} />
    </main>
  );
}
