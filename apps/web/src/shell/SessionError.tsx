'use client';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { ErrorState } from '@insmartfix/ui-web';
import { TopBar } from './TopBar';

/** The account lookup failed for a reason other than a bad session (network, 5xx): Retry. */
export function SessionError() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <>
      <TopBar title="InsmartFix" />
      <main className="p-4">
        <ErrorState
          data-testid="session-error"
          message="Couldn't load your account"
          retrying={pending}
          onRetry={() => start(() => router.refresh())}
        />
      </main>
    </>
  );
}
