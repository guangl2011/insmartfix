'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { OFFER_UNAVAILABLE_TOAST } from '@insmartfix/core';
import {
  apiErrorInfo,
  newIdempotencyKey,
  type LifecycleStage,
  type TransitionResponse,
  type WorkOrderDetail,
} from '@insmartfix/contracts';
import {
  DeclineSheet,
  DecisionSummaryCard,
  LifecycleTracker,
  UndoNotice,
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
import { BackLink } from './BackLink';
import { primaryAction } from './primaryAction';

export const DETAIL_COPY = {
  loadFailed: "Couldn't load this job",
  refreshFailed: "Couldn't refresh this job. Showing the last packet you loaded.",
  offlineCopy: "You're offline. Showing the last packet you loaded.",
  lifecycleHint: "Completing this job isn't available on the web yet.",
  stepInvalid: 'That step was already recorded. Showing the latest.',
  undone: 'Undone.',
  gone: 'This job is no longer available.',
  actionFailed: "Couldn't reach the server. Please try again.",
  offlineAction: "You're offline. Reconnect to respond to this offer.",
} as const;

type StepKind = 'en_route' | 'arrived';
const STAGE_OF: Record<StepKind, LifecycleStage> = { en_route: 'EN_ROUTE', arrived: 'ARRIVED' };
/** The inline confirm and the Undo notice (D§6.5, FR-6.2). */
export const CONFIRM_COPY: Record<StepKind, string> = {
  en_route: 'Mark en route? This is logged.',
  arrived: 'Mark arrived? This is logged.',
};
const DONE_COPY: Record<StepKind, string> = {
  en_route: 'Marked en route.',
  arrived: 'Marked arrived.',
};

export interface JobViewProps {
  detail: WorkOrderDetail;
  /**
   * This is the last packet this device holds, not a fresh one: `error` (the server could not be
   * reached or answered with an error, so a refresh is worth offering) or `offline`.
   */
  stale?: false | 'error' | 'offline';
  /** Rendered inside another screen (the offline read from the inbox): no page chrome of its own. */
  onBack?: () => void;
  /** Reload the job from the server (default: re-run the page). */
  onRetry?: () => void;
  /** Test seam for the same-origin API. */
  api?: BrowserApiOptions;
}

function Shell({ embedded, children }: { embedded: boolean; children: React.ReactNode }) {
  return embedded ? (
    <div data-testid="job-screen" className="flex flex-1 flex-col">
      {children}
    </div>
  ) : (
    <main data-testid="job-screen" className="flex flex-1 flex-col">
      {children}
    </main>
  );
}

/**
 * Work-order detail (D§6.3, FR-3.1 to FR-3.8, FR-4.1): header with a neutral state pill and the
 * countdown, the decision summary, the packet (or the honest no-history panel), and a sticky action
 * bar with exactly one primary for the current state. Accept answers with the full detail, so the
 * packet is ready without a second fetch (T-ACC-1). The last good detail is kept on the device for
 * offline reads (FR-3.8).
 */
export function JobView({
  detail: serverDetail,
  stale = false,
  onBack,
  onRetry,
  api,
}: JobViewProps) {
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

  // Align the countdown with the server clock before paint (FR-2.4).
  useLayoutEffect(() => {
    clock.observe(detail.server_time);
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
  const declineLock = useRef(false);

  const toLogin = useCallback(() => router.replace('/login'), [router]);

  // Lifecycle (FR-6.1 to FR-6.4): confirm, advance, then a 10 s Undo. The stage is server state.
  const [confirming, setConfirming] = useState<StepKind | null>(null);
  const [stepping, setStepping] = useState(false);
  const [barHeight, setBarHeight] = useState(0);
  const stepLock = useRef(false);
  const [undo, setUndo] = useState<{ eventId: string; step: StepKind } | null>(null);
  const [undoing, setUndoing] = useState(false);
  const undoLock = useRef(false);
  const expireUndo = useCallback(() => setUndo(null), []);

  // One Idempotency-Key per logical mutation (D12, T-IDEM-1). A retry after a thrown error or a 5xx
  // MUST reuse the key, so a lost response cannot write a second memory event (they are insert-only);
  // the entry is dropped only on a definitive answer (2xx or 4xx). The map dies with the screen.
  const keys = useRef(new Map<string, string>());
  const keyFor = (scope: string) => {
    let k = keys.current.get(scope);
    if (!k) {
      k = newIdempotencyKey();
      keys.current.set(scope, k);
    }
    return k;
  };
  const settled = (scope: string, status: number) => {
    if (status < 500) keys.current.delete(scope);
  };

  // Escape backs out of the inline confirm (nothing has been written yet).
  useEffect(() => {
    if (!confirming) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !stepLock.current) setConfirming(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [confirming]);

  function applyTransition(data: TransitionResponse) {
    // Optimistic from the response; the background refresh below replaces `dispatch_state` (which the
    // client only infers from the stage) with the server's value.
    router.refresh();
    setOverride({
      ...detail,
      lifecycle_stage: data.lifecycle_stage,
      lifecycle_history: data.history,
      // Both stages sit inside the backend IN_PROGRESS; undoing the first one is back to ACCEPTED.
      dispatch_state: data.lifecycle_stage ? 'IN_PROGRESS' : 'ACCEPTED',
      last_advanced_at: data.server_time,
      server_time: data.server_time,
    });
  }

  async function onStep(step: StepKind) {
    if (stepLock.current) return;
    if (!online) return setToast(DETAIL_COPY.offlineAction);
    stepLock.current = true;
    setStepping(true);
    const scope = `advance:${detail.wo_id}:${STAGE_OF[step]}`;
    try {
      const res = await browserApi.POST('/v1/workorders/{wo}/transition', {
        params: {
          path: { wo: detail.wo_id },
          header: { 'Idempotency-Key': keyFor(scope) },
        },
        body: { action: 'advance', stage: STAGE_OF[step] },
      });
      settled(scope, res.response.status);
      if (res.data) {
        applyTransition(res.data);
        setConfirming(null);
        // A replayed key returns the original event, so a retry after a lost response restores Undo.
        setUndo({ eventId: res.data.event_id, step });
      } else if (res.response.status === 401) toLogin();
      else if (res.response.status === 409) {
        // Out of order or already recorded elsewhere (another device): show the server's truth.
        setConfirming(null);
        setToast(DETAIL_COPY.stepInvalid);
        router.refresh();
      } else setToast(DETAIL_COPY.actionFailed);
    } catch {
      setToast(DETAIL_COPY.actionFailed);
    } finally {
      stepLock.current = false;
      setStepping(false);
    }
  }

  async function onUndo() {
    if (!undo || undoLock.current) return;
    if (!online) return setToast(DETAIL_COPY.offlineAction);
    undoLock.current = true;
    setUndoing(true);
    const scope = `undo:${detail.wo_id}:${undo.eventId}`;
    try {
      const res = await browserApi.POST('/v1/workorders/{wo}/transition', {
        params: {
          path: { wo: detail.wo_id },
          header: { 'Idempotency-Key': keyFor(scope) },
        },
        body: { action: 'undo', corrects_event_id: undo.eventId },
      });
      settled(scope, res.response.status);
      if (res.data) {
        applyTransition(res.data);
        setUndo(null);
        setToast(DETAIL_COPY.undone);
      } else if (res.response.status === 401) toLogin();
      else if (res.response.status === 409) {
        setUndo(null);
        setToast(DETAIL_COPY.stepInvalid);
        router.refresh();
      } else setToast(DETAIL_COPY.actionFailed);
    } catch {
      setToast(DETAIL_COPY.actionFailed);
    } finally {
      undoLock.current = false;
      setUndoing(false);
    }
  }

  async function onAccept() {
    if (acceptLock.current) return;
    if (!online) return setToast(DETAIL_COPY.offlineAction);
    acceptLock.current = true;
    setAccepting(true);
    const scope = `accept:${detail.wo_id}`;
    try {
      const res = await browserApi.POST('/v1/me/accept/{wo}', {
        params: {
          path: { wo: detail.wo_id },
          header: { 'Idempotency-Key': keyFor(scope) },
        },
      });
      settled(scope, res.response.status);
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
    if (declineLock.current) return;
    declineLock.current = true;
    setDeclining(true);
    // A different body is a different mutation and needs its own key (else 422).
    const scope = `decline:${detail.wo_id}:${body.reason ?? ''}:${body.note ?? ''}`;
    try {
      const res = await browserApi.POST('/v1/me/decline/{wo}', {
        params: {
          path: { wo: detail.wo_id },
          header: { 'Idempotency-Key': keyFor(scope) },
        },
        body,
      });
      settled(scope, res.response.status);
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
      declineLock.current = false;
      setDeclining(false);
    }
  }

  const action = primaryAction(detail);
  const isOffer = detail.dispatch_state === 'PENDING';
  const showPacket = detail.pre_diagnostic_available && detail.packet;

  return (
    <>
      {onBack ? (
        <div className="flex min-h-[56px] items-center gap-2 border-b border-border bg-surface-2 px-4">
          <BackLink onBack={onBack} />
          <h2 className="m-0 flex-1 truncate text-headline text-primary">Work order</h2>
        </div>
      ) : (
        <TopBar title="Work order" leading={<BackLink />} />
      )}
      <Shell embedded={!!onBack}>
        <div className="flex flex-col gap-4 p-4">
          {stale === 'offline' ? (
            <p
              role="status"
              data-testid="detail-stale"
              className="m-0 rounded-lg border border-border-strong bg-surface-1 p-4 text-body-strong text-primary"
            >
              {DETAIL_COPY.offlineCopy}
            </p>
          ) : stale ? (
            <ErrorState
              data-testid="detail-stale"
              message={DETAIL_COPY.refreshFailed}
              onRetry={onRetry ?? (() => router.refresh())}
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
            {['ACCEPTED', 'IN_PROGRESS', 'COMPLETED'].includes(detail.dispatch_state) ? (
              <LifecycleTracker
                stage={detail.lifecycle_stage ?? null}
                completed={detail.dispatch_state === 'COMPLETED'}
              />
            ) : null}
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
            onHeight={setBarHeight}
            label={confirming ? 'Confirm' : action.label}
            busy={accepting || stepping}
            busyLabel={accepting ? 'Accepting…' : 'Saving…'}
            // A copy we know is stale must not be accepted: the offer may be long gone.
            disabled={!online || declining || undoing || !!stale}
            hint={
              confirming
                ? CONFIRM_COPY[confirming]
                : action.kind === 'complete'
                  ? DETAIL_COPY.lifecycleHint
                  : undefined
            }
            onPrimary={
              action.kind === 'accept'
                ? () => void onAccept()
                : action.kind === 'complete'
                  ? undefined
                  : confirming
                    ? () => void onStep(confirming)
                    : () => setConfirming(action.kind as StepKind)
            }
            notice={
              undo ? (
                <UndoNotice
                  key={undo.eventId}
                  message={DONE_COPY[undo.step]}
                  busy={undoing}
                  onUndo={() => void onUndo()}
                  onExpire={expireUndo}
                />
              ) : undefined
            }
            secondary={
              isOffer ? (
                <Button
                  variant="quiet"
                  data-testid="detail-decline"
                  aria-label="Decline this job"
                  disabled={!online || accepting || !!stale}
                  onClick={() => setDeclineOpen(true)}
                >
                  Decline
                </Button>
              ) : confirming ? (
                <Button
                  variant="quiet"
                  data-testid="step-cancel"
                  disabled={stepping}
                  onClick={() => setConfirming(null)}
                >
                  Cancel
                </Button>
              ) : undefined
            }
          />
        ) : null}
      </Shell>

      <DeclineSheet
        key={declineOpen ? 'open' : 'closed'}
        open={declineOpen}
        busy={declining}
        onDismiss={() => setDeclineOpen(false)}
        onDecline={(body) => void onDecline(body)}
      />
      <Toast
        message={toast}
        onHide={hideToast}
        bottomOffsetPx={barHeight ? barHeight + 12 : undefined}
      />
    </>
  );
}
