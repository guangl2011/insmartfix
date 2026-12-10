'use client';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { ErrorState } from '@insmartfix/ui-web';

/** The first load failed (nothing to keep on screen yet): say so and offer Retry (D§6.2). */
export function InboxError() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="p-4">
      <ErrorState
        data-testid="inbox-error"
        message="Couldn't load your jobs"
        retrying={pending}
        onRetry={() => start(() => router.refresh())}
      />
    </div>
  );
}
