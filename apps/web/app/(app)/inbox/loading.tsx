import { SkeletonList } from '@insmartfix/ui-web';
import { TopBar } from '@/src/shell';

/** Skeleton cards, never a spinner (D§6.2, T-INBOX-7). */
export default function InboxLoading() {
  return (
    <>
      <TopBar title="Inbox" />
      <main className="p-4">
        <SkeletonList label="Loading your jobs" count={3} />
      </main>
    </>
  );
}
