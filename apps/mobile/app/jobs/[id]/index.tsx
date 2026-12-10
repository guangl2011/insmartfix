import { OFFER_UNAVAILABLE_TOAST } from '@insmartfix/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '@/src/auth';
import { useServices } from '@/src/data';
import { ActionBar } from '@/src/detail/ActionBar';
import { createDetailActions } from '@/src/detail/actions';
import {
  createLifecycleActions,
  type LifecycleEvent,
  type LifecycleStage,
} from '@/src/detail/lifecycle';
import { LifecycleTracker } from '@/src/detail/LifecycleTracker';
import { UndoBar } from '@/src/detail/UndoBar';
import { DecisionSummary } from '@/src/detail/DecisionSummary';
import { NoHistoryPanel, PacketSections } from '@/src/detail/PacketSections';
import { primaryAction } from '@/src/detail/primaryAction';
import { useWorkOrder } from '@/src/detail/useWorkOrder';
import { DeclineSheet, SlaCountdown, matchLabel, type DeclineReason } from '@/src/inbox';
import { TopBar } from '@/src/shell';
import { MIN_TARGET, useTheme } from '@/src/theme';
import {
  AppText,
  Banner,
  Button,
  EmptyState,
  ErrorState,
  Sheet,
  Skeleton,
  StatusChip,
  Toast,
  dispatchLabel,
} from '@/src/ui';

export const DETAIL_COPY = {
  loadFailed: "Couldn't load this job",
  offline: "You're offline. Showing the last packet you loaded.",
  gone: 'This job is no longer available.',
  actionFailed: "Couldn't reach the server. Please try again.",
  offlineAction: "You're offline. Reconnect to respond to this offer.",
  offlineLifecycle: "You're offline. Reconnect to update this job.",
  conflict: 'This job changed elsewhere. Showing the latest.',
  logged: {
    EN_ROUTE: 'Marked en route',
    ARRIVED: 'Marked arrived',
  } as Record<LifecycleStage, string>,
  confirmBody: 'This is logged.',
} as const;

function goToInbox() {
  router.replace('/inbox');
}

/** Work-order detail (design §6.3, FR-3.1–3.8). */
export default function JobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { api } = useSession();
  const { clock, connectivity } = useServices();
  const { view, retry, retrying, setDetail } = useWorkOrder(id);
  const actions = useMemo(() => createDetailActions(api), [api]);
  const lifecycle = useMemo(() => createLifecycleActions(api), [api]);
  const [confirmStage, setConfirmStage] = useState<LifecycleStage | null>(null);
  const [advancing, setAdvancing] = useState(false);
  const [undo, setUndo] = useState<{ eventId: string; message: string } | null>(null);
  const [undoing, setUndoing] = useState(false);
  const expireUndo = useCallback(() => setUndo(null), []);
  const [accepting, setAccepting] = useState(false);
  const [declineOpen, setDeclineOpen] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const hideToast = useCallback(() => setToast(null), []);

  const back = (
    <Pressable
      testID="detail-back"
      accessibilityRole="button"
      accessibilityLabel="Back to inbox"
      onPress={() => (router.canGoBack() ? router.back() : goToInbox())}
      style={styles.back}
    >
      <AppText variant="bodyStrong">‹ Back</AppText>
    </Pressable>
  );

  const detail = view.status === 'ready' ? view.detail : null;
  const offline = view.status === 'ready' && view.offline;
  const action = detail ? primaryAction(detail) : null;
  const isOffer = detail?.dispatch_state === 'PENDING';

  const accept = async () => {
    if (!detail || accepting) return;
    if (!connectivity.isOnline()) return setToast(DETAIL_COPY.offlineAction);
    setAccepting(true);
    const out = await actions.accept(detail.wo_id);
    setAccepting(false);
    if (out.kind === 'accepted')
      setDetail(out.detail); // the full packet, no second fetch (T-ACC-1)
    else if (out.kind === 'unavailable') {
      setToast(OFFER_UNAVAILABLE_TOAST);
      void retry();
    } else setToast(DETAIL_COPY.actionFailed);
  };

  const stageFor = (kind: string): LifecycleStage | null =>
    kind === 'en_route' ? 'EN_ROUTE' : kind === 'arrived' ? 'ARRIVED' : null;

  /** Applies the server's answer (stage + history); never a local guess. */
  const applyTransition = (stage: LifecycleStage | null, history: LifecycleEvent[]) => {
    if (!detail) return;
    setDetail({
      ...detail,
      lifecycle_stage: stage,
      lifecycle_history: history,
    });
  };

  const advance = async () => {
    const target = confirmStage;
    if (!detail || !target || advancing) return;
    if (!connectivity.isOnline()) {
      setConfirmStage(null);
      return setToast(DETAIL_COPY.offlineLifecycle);
    }
    setAdvancing(true);
    const out = await lifecycle.advance(detail.wo_id, target);
    setAdvancing(false);
    setConfirmStage(null);
    if (out.kind === 'ok') {
      applyTransition(out.stage, out.history);
      setUndo({ eventId: out.eventId, message: DETAIL_COPY.logged[target] });
      void retry(); // the server decides dispatch_state; refetch it (the stage is already shown)
    } else if (out.kind === 'conflict') {
      setToast(DETAIL_COPY.conflict);
      void retry();
    } else setToast(DETAIL_COPY.actionFailed);
  };

  const undoLast = async () => {
    if (!detail || !undo || undoing) return;
    setUndoing(true);
    const out = await lifecycle.undo(detail.wo_id, undo.eventId);
    setUndoing(false);
    if (out.kind === 'ok') {
      setUndo(null);
      applyTransition(out.stage, out.history);
      void retry();
    } else if (out.kind === 'conflict') {
      setUndo(null);
      setToast(DETAIL_COPY.conflict);
      void retry();
    } else setToast(DETAIL_COPY.actionFailed); // keep the bar: retry until the 10 s window ends
  };

  const decline = async (body: { reason?: DeclineReason; note?: string }) => {
    if (!detail) return;
    if (!connectivity.isOnline()) return setToast(DETAIL_COPY.offlineAction);
    setDeclining(true);
    const out = await actions.decline(detail.wo_id, body);
    setDeclining(false);
    if (out.kind === 'declined') {
      setDeclineOpen(false);
      goToInbox();
    } else if (out.kind === 'unavailable') {
      setDeclineOpen(false);
      setToast(OFFER_UNAVAILABLE_TOAST);
      void retry();
    } else setToast(DETAIL_COPY.actionFailed);
  };

  return (
    <View
      testID="job-screen"
      accessibilityLabel={`Work order ${id}`}
      style={[styles.flex, { backgroundColor: theme.colors.surface0 }]}
    >
      <TopBar title="Work order" leading={back} />
      {offline ? <Banner testID="detail-offline" message={DETAIL_COPY.offline} /> : null}

      {view.status === 'loading' ? (
        <View testID="detail-skeleton" style={styles.content}>
          <Skeleton lines={4} lastLineWidth="50%" testID="detail-skeleton-header" />
          <Skeleton lines={5} testID="detail-skeleton-summary" />
          <Skeleton lines={6} testID="detail-skeleton-packet" />
        </View>
      ) : view.status === 'error' ? (
        <View style={styles.content}>
          <ErrorState
            testID="detail-error"
            message={DETAIL_COPY.loadFailed}
            onRetry={() => void retry()}
            retrying={retrying}
          />
        </View>
      ) : view.status === 'gone' ? (
        <View style={styles.content}>
          <EmptyState
            testID="detail-gone"
            message={DETAIL_COPY.gone}
            action={<Button testID="detail-gone-back" label="Back to inbox" onPress={goToInbox} />}
          />
        </View>
      ) : detail ? (
        <>
          <ScrollView
            testID="detail-scroll"
            contentContainerStyle={[styles.content, { paddingBottom: 24 }]}
          >
            <View
              testID="detail-header"
              style={[
                styles.card,
                { backgroundColor: theme.colors.surface2, borderColor: theme.colors.border },
              ]}
            >
              <View style={styles.top}>
                <View style={styles.flex}>
                  <AppText variant="title" accessibilityRole="header">
                    {detail.asset.name}
                  </AppText>
                  <AppText tone="secondary">
                    {detail.site.name}, {detail.site.location}
                  </AppText>
                </View>
                {isOffer ? (
                  <SlaCountdown deadline={detail.sla_deadline} testID="detail-sla" />
                ) : null}
              </View>
              <AppText>{detail.symptom}</AppText>
              <StatusChip
                label={dispatchLabel(detail.dispatch_state, detail.lifecycle_stage)}
                testID="detail-state"
              />
              {detail.dispatch_state === 'ACCEPTED' ||
              detail.dispatch_state === 'IN_PROGRESS' ||
              detail.dispatch_state === 'COMPLETED' ? (
                <LifecycleTracker
                  stage={detail.lifecycle_stage}
                  completed={detail.dispatch_state === 'COMPLETED'}
                />
              ) : null}
              <AppText tone="secondary">
                {matchLabel(detail.match_score)} · {detail.match_reason}
              </AppText>
            </View>

            {detail.pre_diagnostic_available && detail.decision ? (
              <DecisionSummary decision={detail.decision} now={clock.now()} />
            ) : null}

            {detail.pre_diagnostic_available && detail.packet ? (
              <PacketSections packet={detail.packet} now={clock.now()} />
            ) : (
              <NoHistoryPanel />
            )}
          </ScrollView>

          {undo ? (
            <UndoBar
              message={undo.message}
              busy={undoing}
              onUndo={() => void undoLast()}
              onExpire={expireUndo}
            />
          ) : null}
          {action ? (
            <ActionBar
              action={action}
              busy={accepting}
              disabled={offline || declining}
              onPrimary={
                action.kind === 'accept'
                  ? () => void accept()
                  : stageFor(action.kind)
                    ? () => setConfirmStage(stageFor(action.kind))
                    : action.kind === 'complete'
                      ? () => router.push({ pathname: '/jobs/[id]/complete', params: { id } })
                      : undefined
              }
              onDecline={isOffer ? () => setDeclineOpen(true) : undefined}
            />
          ) : (
            <View style={{ height: insets.bottom }} />
          )}
        </>
      ) : null}

      <DeclineSheet
        visible={declineOpen}
        busy={declining}
        onDismiss={() => setDeclineOpen(false)}
        onDecline={(body) => void decline(body)}
      />
      <Sheet
        visible={confirmStage !== null}
        title={confirmStage === 'ARRIVED' ? 'Mark arrived?' : 'Mark en route?'}
        onDismiss={() => !advancing && setConfirmStage(null)}
        testID="lifecycle-confirm"
      >
        <AppText>{DETAIL_COPY.confirmBody}</AppText>
        <View style={styles.confirmActions}>
          <Button
            label="Cancel"
            variant="quiet"
            testID="lifecycle-cancel"
            disabled={advancing}
            onPress={() => setConfirmStage(null)}
          />
          <Button
            label={confirmStage === 'ARRIVED' ? 'Mark arrived' : 'Mark en route'}
            testID="lifecycle-confirm-button"
            busy={advancing}
            onPress={() => void advance()}
          />
        </View>
      </Sheet>
      <Toast message={toast} onHide={hideToast} testID="detail-toast" />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, gap: 16 },
  card: { borderWidth: 1, borderRadius: 6, padding: 16, gap: 10 },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  confirmActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12 },
  back: { minHeight: MIN_TARGET, minWidth: MIN_TARGET, justifyContent: 'center' },
});
