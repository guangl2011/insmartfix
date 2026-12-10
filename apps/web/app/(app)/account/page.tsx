import { EmptyState } from '@insmartfix/ui-web';
import { TopBar } from '@/src/shell';

// M4-T11 replaces this with the identity card and Sign out.
export default function AccountPage() {
  return (
    <>
      <TopBar title="Account" />
      <main className="flex flex-col gap-4 p-4">
        <EmptyState message="Your account details show up here." />
      </main>
    </>
  );
}
