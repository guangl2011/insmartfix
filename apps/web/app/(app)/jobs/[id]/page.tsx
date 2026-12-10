import { EmptyState } from '@insmartfix/ui-web';
import { TopBar } from '@/src/shell';

// M4-T7 replaces this with the work-order detail.
export default function JobPage() {
  return (
    <>
      <TopBar title="Job" />
      <main className="flex flex-col gap-4 p-4">
        <EmptyState message="The job details show up here." />
      </main>
    </>
  );
}
