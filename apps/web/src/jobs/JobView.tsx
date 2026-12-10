'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OFFER_UNAVAILABLE_TOAST } from '@insmartfix/core';
import { apiErrorInfo, newIdempotencyKey, type WorkOrderDetail } from '@insmartfix/contracts';
import {
  DeclineSheet,
  DecisionSummaryCard,
  ErrorState,
  matchLabel,
  NoHistoryPanel,
  PreDiagnosticPacket,
  StatusChip,
  StickyActionBar,
  Toast,
  Button,
  dispatchLabel,
  type DeclineReason,
} from '@insmartfix/ui-web';
import { createBrowserApi, type BrowserApiOptions } from '../data/browser';
import { createLocalStorage } from '../adapters';
import { OfferSla } from '../inbox/useSla';
import { TopBar, useMe, useOnline, useShellPorts } from '../shell';
import { writeCachedDetail } from './cache';
import { primaryAction } from './primaryAction';

export const DETAIL_COPY = {
  loadFailed: "Couldn't load this job",
  refreshFailed: "Couldn't refresh this job. Showing the last packet you loaded.",
  gone: 'This job is no longer available.',
  actionFailed: "Couldn't reach the server. Please try again.",
  offlineAction: "You're offline. Reconnect to respond to this offer.",
} as const;

export interface JobViewProps {
  detail: WorkOrderDetail;
  /** The server could not be reached or answered with an error: this is the last packet we hold. */
  stale?: boolean;
  /** Test seam for the same-origin API. */
  api?: BrowserApiOptions;
}

/** The back link used in the title bar: a >= 44 px target. */
function BackLink() {
  return (
    <Link
      href="/inbox"
      aria-label="Back to inbox"
      className="inline-flex min-h-tap min-w-tap items-center rounded-sm text-body-strong text-primary no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      ‹ Inbox
    </Link>
  );
}

/**
 * Work-order detail (D§6.3, FR-3.1 to FR-3.8, FR-4.1): header with a neutral state pill and the
 * countdown, the decision summary, the packet (or the honest no-history panel), and a sticky action
 * bar with exactly one primary for the current state. Accept answers with the full detail, so the
 * packet is ready without a second fetch (T-ACC-1). The last good detail is kept on the device for
 * offline reads (FR-3.8).
 */
export function JobView({ detail: serverDetail, stale = false, api }: JobViewProps) {
  const router = useRouter();
  const me = useMe();
  const { clock } = useShellPorts();
  const online = useOnline();
  const browserApi = useMemo(() => createBrowserApi(api), [api]);
  const storage = useMemo(() => createLocalStorage(), []);

  // The accept response is newer than the page that was rendered before it (FR-4.1, T-ACC-1).
  const [override, setOverride] = useState<WorkOrderDetail | null>(null);
  const detail =
    override && Date.parse(override.server_time) >= Date.parse(serverDetail.server_time)
      ? override
      : serverDetail;

  useMemo(() => {
    if (typeof window !== 'undefined') clock.observe(detail.server_time);
  }, [clock, detail.server_time]);

  // Keep the last good packet for offline reads; never cache a copy we already know is stale.
  useEffect(() => {
    if (!stale) void writeCachedDetail(storage, me.user_id, detail);
  }, [storage, me.user_id, detail, stale]);

  const [toast, setToast] = useState<string | null>(null);
  const hideToast = useCallback(() => setToast(null), []);
  const [accepting, setAccepting] = useState(false);
  const acceptLock = useRef(false);
  const [declineOpen, setDeclineOpen] = useState(false);
  const [declining, setDeclining] = useState(false);

  const toLogin = useCallback(() => router.replace('/login'), [router]);

  async function onAccept() {
    if (acceptLock.current) return;
    if (!online) return setToast(DETAIL_COPY.offlineAction);
    acceptLock.current = true;
    setAccepting(true);
    try {
      const res = await browserApi.POST('/v1/me/accept/{wo}', {
        params: {
          path: { wo: detail.wo_id },
          header: { 'Idempotency-Key': newIdempotencyKey() },
        },
      });
      if (res.data)
        setOverride(res.data); // the full packet, no second fetch
      else if (res.response.status === 401) toLogin();
      else if (
        res.response.status === 409 &&
        apiErrorInfo(res.error).code === 'OFFER_UNAVAILABLE'
      ) {
        setToast(OFFER_UNAVAILABLE_TOAST);
        router.refresh();
      } else setToast(DETAIL_COPY.actionFailed);
    } catch {
      setToast(DETAIL_COPY.actionFailed);
    } finally {
      acceptLock.current = false;
      setAccepting(false);
    }
  }

  async function onDecline(body: { reason?: DeclineReason; note?: string }) {
    if (!online) return setToast(DETAIL_COPY.offlineAction);
    setDeclining(true);
    try {
      const res = await browserApi.POST('/v1/me/decline/{wo}', {
        params: {
          path: { wo: detail.wo_id },
          header: { 'Idempotency-Key': newIdempotencyKey() },
        },
        body,
      });
      if (res.response.ok) {
        setDeclineOpen(false);
        router.replace('/inbox');
      } else if (res.response.status === 401) toLogin();
      else if (res.response.status === 409) {
        setDeclineOpen(false);
        setToast(OFFER_UNAVAILABLE_TOAST);
        router.refresh();
      } else setToast(DETAIL_COPY.actionFailed);
    } catch {
      setToast(DETAIL_COPY.actionFailed);
    } finally {
      setDeclining(false);
    }
  }

  const action = primaryAction(detail);
  const isOffer = detail.dispatch_state === 'PENDING';
  const showPacket = detail.pre_diagnostic_available && detail.packet;

  return (
    <>
      <TopBar title="Work order" leading={<BackLink />} />
      <main data-testid="job-screen" className="flex flex-1 flex-col">
        <div className="flex flex-col gap-4 p-4">
          {stale ? (
            <ErrorState
              data-testid="detail-stale"
              message={DETAIL_COPY.refreshFailed}
              onRetry={() => router.refresh()}
            />
          ) : null}

          <section
            data-testid="detail-header"
            aria-label="Job"
            className="flex flex-col gap-2.5 rounded-lg border border-border bg-surface-2 p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <h2 className="m-0 text-headline text-primary">{detail.asset.name}</h2>
                <p className="m-0 text-body text-secondary">
                  {detail.site.name}, {detail.site.location}
                </p>
              </div>
              {isOffer ? (
                <OfferSla deadline={detail.sla_deadline} announce data-testid="detail-sla" />
              ) : null}
            </div>
            <p className="m-0 text-body text-primary">{detail.symptom}</p>
            <div>
              <StatusChip
                data-testid="detail-state"
                label={dispatchLabel(detail.dispatch_state, detail.lifecycle_stage)}
              />
            </div>
            <p className="m-0 text-body text-secondary">
              {matchLabel(detail.match_score)} · {detail.match_reason}
            </p>
          </section>

          {detail.pre_diagnostic_available && detail.decision ? (
            <DecisionSummaryCard decision={detail.decision} now={clock.now()} />
          ) : null}

          {showPacket ? (
            <PreDiagnosticPacket packet={detail.packet!} now={clock.now()} />
          ) : (
            <NoHistoryPanel />
          )}
        </div>

        {action ? (
          <StickyActionBar
            label={action.label}
            busy={accepting}
            busyLabel="Accepting…"
            disabled={!online || declining}
            onPrimary={action.kind === 'accept' ? () => void onAccept() : undefined}
            secondary={
              isOffer ? (
                <Button
                  variant="quiet"
                  data-testid="detail-decline"
                  aria-label="Decline this job"
                  disabled={!online || accepting}
                  onClick={() => setDeclineOpen(true)}
                >
                  Decline
                </Button>
              ) : undefined
            }
          />
        ) : null}
      </main>

      <DeclineSheet
        key={declineOpen ? 'open' : 'closed'}
        open={declineOpen}
        busy={declining}
        onDismiss={() => setDeclineOpen(false)}
        onDecline={(body) => void onDecline(body)}
      />
      <Toast message={toast} onHide={hideToast} />
    </>
  );
}
