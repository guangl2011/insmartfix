'use client';
import { Banner } from '@insmartfix/ui-web';
import { useOnline } from './ShellProvider';

export const OFFLINE_MESSAGE = "You're offline — showing your last update";

/** FR-2.7: a thin persistent banner. The live region stays mounted; only its message changes. */
export function OfflineBanner() {
  const online = useOnline();
  return <Banner data-testid="offline-banner" message={online ? null : OFFLINE_MESSAGE} />;
}
