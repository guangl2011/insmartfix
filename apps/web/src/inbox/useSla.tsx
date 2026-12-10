'use client';
import { useEffect, useState } from 'react';
import { formatSla, slaRemainingMs, type SlaDisplay } from '@insmartfix/core';
import { SlaCountdown } from '@insmartfix/ui-web';
import { useShellPorts } from '../shell';

const TICK_MS = 1_000;

/** The countdown on the SERVER clock, re-evaluated every second while mounted (FR-2.4). */
export function useSlaDisplay(
  deadline: string | null | undefined,
  serverExpired = false,
): SlaDisplay | null {
  const { clock } = useShellPorts();
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!deadline || serverExpired) return;
    const interval = setInterval(() => setTick((n) => n + 1), TICK_MS);
    return () => clearInterval(interval);
  }, [deadline, serverExpired]);
  const remaining = slaRemainingMs(deadline, clock);
  if (remaining === null && !serverExpired) return null;
  return formatSla(remaining ?? 0, { serverExpired });
}

export function OfferSla({
  deadline,
  serverExpired,
  announce,
  'data-testid': testId,
}: {
  deadline: string | null | undefined;
  serverExpired?: boolean;
  announce?: boolean;
  'data-testid'?: string;
}) {
  const display = useSlaDisplay(deadline, serverExpired);
  return display ? (
    <SlaCountdown data-testid={testId} display={display} announce={announce} />
  ) : null;
}
