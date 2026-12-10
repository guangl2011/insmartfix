'use client';
import Link from 'next/link';
import { useMemo } from 'react';
import { sortActive, sortOffers } from '@insmartfix/core';
import type { OfferSummary, ScheduleResponse } from '@insmartfix/contracts';
import { EmptyState, OfferCard } from '@insmartfix/ui-web';
import { useOnline, useShellPorts } from '../shell';
import { OfferSla } from './useSla';

export const EMPTY_OFFERS =
  "No open offers right now. We'll show new dispatch here the moment it arrives.";

export interface InboxViewProps {
  schedule: ScheduleResponse;
}

/**
 * The two inbox groups (D§6.2, FR-2.1 to FR-2.3, FR-2.7, FR-2.8): Offers by soonest deadline,
 * Active by most recently advanced. An empty Active group collapses and the voice group is hidden
 * while empty. Cards are read-only and dimmed while offline.
 */
export function InboxView({ schedule }: InboxViewProps) {
  const { clock } = useShellPorts();
  const online = useOnline();

  // Align the countdown with the server before the first paint of the cards (FR-2.4).
  useMemo(() => {
    if (typeof window !== 'undefined') clock.observe(schedule.server_time);
  }, [clock, schedule.server_time]);

  const offers = useMemo(() => sortOffers(schedule.offers), [schedule.offers]);
  const active = useMemo(() => sortActive(schedule.active), [schedule.active]);
  const voice = schedule.voice_bookings ?? [];

  return (
    <div className="flex flex-col gap-6 p-4">
      <Group title="Offers" count={offers.length} headingId="offers-heading">
        {offers.length === 0 ? (
          <li>
            <EmptyState data-testid="empty-offers" message={EMPTY_OFFERS} />
          </li>
        ) : (
          offers.map((o) => (
            <li key={o.wo_id}>
              <OfferCard
                offer={o}
                variant="offer"
                href={`/jobs/${o.wo_id}`}
                linkAs={Link}
                dimmed={!online}
                sla={<OfferSla deadline={o.sla_deadline} data-testid={`offer-${o.wo_id}-sla`} />}
              />
            </li>
          ))
        )}
      </Group>

      {active.length > 0 ? (
        <Group title="Active" count={active.length} headingId="active-heading">
          {active.map((o) => (
            <li key={o.wo_id}>
              <OfferCard
                offer={o}
                variant="active"
                href={`/jobs/${o.wo_id}`}
                linkAs={Link}
                dimmed={!online}
              />
            </li>
          ))}
        </Group>
      ) : null}

      {voice.length > 0 ? (
        <Group title="Voice bookings" count={voice.length} headingId="voice-heading">
          {(voice as OfferSummary[]).map((o) => (
            <li key={o.wo_id}>
              <OfferCard
                offer={o}
                variant="active"
                href={`/jobs/${o.wo_id}`}
                linkAs={Link}
                dimmed={!online}
              />
            </li>
          ))}
        </Group>
      ) : null}
    </div>
  );
}

function Group({
  title,
  count,
  headingId,
  children,
}: {
  title: string;
  count: number;
  headingId: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="m-0 text-title text-primary">
        {title}
        <span className="sr-only"> ({count})</span>
      </h2>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">{children}</ul>
    </section>
  );
}
