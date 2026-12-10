import { redirect } from 'next/navigation';
import { getSchedule } from '@/src/data/session';
import { InboxError, InboxView } from '@/src/inbox';
import { TopBar } from '@/src/shell';

export const dynamic = 'force-dynamic';

/** Inbox (D§6.2): the schedule is resolved on the server, so the first paint already has the cards. */
export default async function InboxPage() {
  const result = await getSchedule();
  if (result.kind === 'unauthenticated') redirect('/login');
  return (
    <>
      <TopBar title="Inbox" />
      <main>
        {result.kind === 'ok' ? <InboxView schedule={result.schedule} /> : <InboxError />}
      </main>
    </>
  );
}
