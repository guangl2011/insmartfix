'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OFFER_UNAVAILABLE_TOAST, sortActive, sortOffers } from '@insmartfix/core';
import type { OfferSummary, ScheduleResponse } from '@insmartfix/contracts';
import {
  AcceptDeclineActions,
  DeclineSheet,
  EmptyState,
  ErrorState,
  OfferCard,
  Toast,
  type DeclineReason,
} from '@insmartfix/ui-web';
import { useOnline, useShellPorts } from '../shell';
import { OfferSla } from './useSla';
import { useInboxSync, type InboxSyncDeps } from './useInboxSync';

export const EMPTY_OFFERS =
  "No open offers right now. We'll show new dispatch here the moment it arrives.";
export const LOAD_ERROR = "Couldn't load your jobs";
export const OFFLINE_ACTION_TOAST =
  'You need a connection to do that. Try again when you are back online.';
export const ACCEPT_FAILED_TOAST = "Couldn't accept this offer. Try again.";
export const DECLINE_FAILED_TOAST = "Couldn't decline this offer. Try again.";

export interface InboxViewProps {
  schedule: ScheduleResponse;
  /** Test seam for the same-origin API. */
  sync?: InboxSyncDeps;
}

/**
 * The inbox (D§6.2, FR-2.1 to FR-2.8, FR-4.1, FR-4.2): Offers by soonest deadline, Active by most
 * recently advanced; refreshed every 20 s and on focus; a failed refresh keeps the last list and
 * shows Retry; cards are read-only while offline; Accept is server-authoritative.
 */
export function InboxView({ schedule, sync }: InboxViewProps) {
  const router = useRouter();
  const { clock } = useShellPorts();
  const online = useOnline();
  const toLogin = useCallback(() => router.replace('/login'), [router]);
  const inbox = useInboxSync(schedule, { ...sync, onUnauthorized: toLogin });

  // Align the countdown with the server before the first paint of the cards (FR-2.4).
  useMemo(() => {
    if (typeof window !== 'undefined') clock.observe(schedule.server_time);
  }, [clock, schedule.server_time]);

  // Offers declined on this device leave at once, whatever an in-flight poll still says (FR-4.2).
  const [declined, setDeclined] = useState<ReadonlySet<string>>(new Set());
  const offers = useMemo(
    () => sortOffers<OfferSummary>(inbox.offers).filter((o) => !declined.has(o.wo_id)),
    [inbox.offers, declined],
  );
  const active = useMemo(() => sortActive<OfferSummary>(inbox.active), [inbox.active]);
  const voice = inbox.voice;

  const [toast, setToast] = useState<string | null>(null);
  const [accepting, setAccepting] = useState<string | null>(null);
  // A ref, not state, so a fast double tap cannot start two accepts before React re-renders.
  const acceptLock = useRef(false);
  const [declineFor, setDeclineFor] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);

  // The stale-offer race: the server already moved this offer on (FR-2.6).
  const { controller } = inbox;
  useEffect(
    () =>
      controller.onEvent((event) => {
        if (event.type === 'toast') setToast(event.message);
      }),
    [controller],
  );

  async function onAccept(woId: string) {
    if (acceptLock.current) return;
    acceptLock.current = true;
    setAccepting(woId);
    const result = await inbox.controller.accept(woId);
    acceptLock.current = false;
    setAccepting(null);
    if (result.kind === 'accepted') router.push(`/jobs/${woId}`);
    else if (result.kind === 'offline') setToast(OFFLINE_ACTION_TOAST);
    else if (result.kind === 'failed') {
      if (result.status === 401) toLogin();
      else setToast(ACCEPT_FAILED_TOAST);
    }
    // 'unavailable': the controller already emitted the toast and refreshed.
  }

  async function onDecline(body: { reason?: DeclineReason; note?: string }) {
    if (!declineFor) return;
    setDeclining(true);
    const result = await inbox.decline(declineFor, body);
    setDeclining(false);
    if (result.kind === 'declined') {
      setDeclined((prev) => new Set(prev).add(declineFor));
      setDeclineFor(null);
    } else if (result.kind === 'unavailable') {
      setDeclined((prev) => new Set(prev).add(declineFor));
      setDeclineFor(null);
      setToast(OFFER_UNAVAILABLE_TOAST);
    } else if (result.kind === 'unauthorized') toLogin();
    else setToast(result.kind === 'offline' ? OFFLINE_ACTION_TOAST : DECLINE_FAILED_TOAST);
  }

  const readOnly = !online || accepting !== null;
  const soonestId = offers[0]?.wo_id;

  return (
    <div className="flex flex-col gap-6 p-4">
      {inbox.status === 'error' ? (
        <ErrorState
          data-testid="inbox-error"
          message={LOAD_ERROR}
          retrying={inbox.refreshing}
          onRetry={() => void inbox.controller.retry()}
        />
      ) : null}

      <Group title="Offers" count={offers.length} headingId="offers-heading">
        {offers.length === 0 ? (
          <li>
            <EmptyState data-testid="empty-offers" message={EMPTY_OFFERS} />
          </li>
        ) : (
          offers.map((o, i) => (
            <li key={o.wo_id}>
              <OfferCard
                offer={o}
                variant="offer"
                href={`/jobs/${o.wo_id}`}
                linkAs={Link}
                dimmed={!online}
                sla={
                  <OfferSla
                    deadline={o.sla_deadline}
                    announce={o.wo_id === soonestId}
                    data-testid={`offer-${o.wo_id}-sla`}
                  />
                }
                actions={
                  <AcceptDeclineActions
                    woId={o.wo_id}
                    assetName={o.asset.name}
                    primary={i === 0}
                    accepting={accepting === o.wo_id}
                    disabled={readOnly}
                    onAccept={(id) => void onAccept(id)}
                    onDecline={setDeclineFor}
                  />
                }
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

      <DeclineSheet
        key={declineFor ?? 'closed'}
        open={declineFor !== null}
        busy={declining}
        onDismiss={() => setDeclineFor(null)}
        onDecline={(body) => void onDecline(body)}
      />
      <Toast message={toast} onHide={() => setToast(null)} />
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
