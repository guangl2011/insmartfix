'use client';
import { ErrorState } from '@insmartfix/ui-web';

/** A screen threw while rendering: say so and offer Retry; the nav stays usable. */
export default function ScreenError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="p-4">
      <ErrorState data-testid="screen-error" message="Something went wrong" onRetry={reset} />
    </main>
  );
}
