import { EmptyState } from '@insmartfix/ui-web';
import { TopBar } from '@/src/shell';

// M4-T5 replaces this with the Offers / Active groups.
export default function InboxPage() {
  return (
    <>
      <TopBar title="Inbox" />
      <main className="flex flex-col gap-4 p-4">
        <EmptyState message="No open offers right now. New jobs show up here." />
      </main>
    </>
  );
}
