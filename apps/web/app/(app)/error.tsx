'use client';
import { ErrorState } from '@insmartfix/ui-web';
import { TopBar } from '@/src/shell/TopBar';

/** A screen threw while rendering: say so and offer Retry; the nav stays usable. */
export default function ScreenError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <TopBar title="InsmartFix" />
      <main className="p-4">
        <ErrorState data-testid="screen-error" message="Something went wrong" onRetry={reset} />
      </main>
    </>
  );
}
