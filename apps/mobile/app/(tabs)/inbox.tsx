import { OFFER_UNAVAILABLE_TOAST } from '@insmartfix/core';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DeclineSheet, OfferActions, OfferCard, useInbox, type DeclineReason } from '@/src/inbox';
import { TopBar } from '@/src/shell';
import { useTheme } from '@/src/theme';
import { AppText, Banner, EmptyState, ErrorState, SkeletonCard, Toast } from '@/src/ui';

export const INBOX_COPY = {
  emptyOffers: "No open offers right now. We'll show new dispatch here the moment it arrives.",
  loadFailed: "Couldn't load your jobs",
  offline: "You're offline — showing your last update",
  actionFailed: "Couldn't save that. Try again.",
  actionOffline: "You're offline. Try again when you're back online.",
} as const;

/** Offer Inbox (design §6.2): Offers (soonest deadline first), then Active jobs (latest first). */
export default function InboxScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { state, controller, decline } = useInbox();
  const [toast, setToast] = useState<string | null>(null);
  const [accepting, setAccepting] = useState<string | null>(null);
  const [declining, setDeclining] = useState<string | null>(null);
  const [declineBusy, setDeclineBusy] = useState(false);
  const hideToast = useCallback(() => setToast(null), []);

  // 409 OFFER_UNAVAILABLE → the non-alarming toast; the card leaves with the next refresh.
  useEffect(
    () =>
      controller.onEvent((e) => {
        if (e.type === 'toast') setToast(e.message);
      }),
    [controller],
  );

  const accept = async (woId: string) => {
    setAccepting(woId);
    const r = await controller.accept(woId);
    setAccepting(null);
    if (r.kind === 'accepted') open(woId);
    else if (r.kind === 'failed') setToast(INBOX_COPY.actionFailed);
    else if (r.kind === 'offline') setToast(INBOX_COPY.actionOffline);
  };
  const submitDecline = async (body: { reason?: DeclineReason; note?: string }) => {
    if (!declining) return;
    setDeclineBusy(true);
    const r = await decline(declining, body);
    setDeclineBusy(false);
    setDeclining(null);
    if (r.kind === 'unavailable') setToast(OFFER_UNAVAILABLE_TOAST);
    else if (r.kind === 'failed') setToast(INBOX_COPY.actionFailed);
    else if (r.kind === 'offline') setToast(INBOX_COPY.actionOffline);
  };

  // Returning to the tab refetches (FR-2.5); the first focus is covered by the initial load.
  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (first.current) first.current = false;
      else void controller.refresh();
    }, [controller]),
  );

  const open = (woId: string) => router.push({ pathname: '/jobs/[id]', params: { id: woId } });
  const loading = state.status === 'loading';
  const hasList = state.lastUpdatedAt !== null;
  const failedFirstLoad = state.status === 'error' && !hasList;
  const offline = state.status === 'offline';

  return (
    <View testID="inbox-screen" style={styles.flex}>
      <TopBar title="Inbox" />
      {/* The live-region wrapper stays mounted so a screen reader hears the message change. */}
      <View accessibilityLiveRegion="polite" testID="inbox-banner-region">
        {offline ? <Banner testID="inbox-offline-banner" message={INBOX_COPY.offline} /> : null}
      </View>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
        refreshControl={
          <RefreshControl
            refreshing={state.refreshing && hasList}
            onRefresh={() => void controller.refresh()}
            tintColor={theme.colors.textSecondary}
          />
        }
      >
        {loading ? (
          <View
            testID="inbox-skeleton"
            accessible
            accessibilityLabel="Loading your jobs"
            accessibilityState={{ busy: true }}
            importantForAccessibility="yes"
            style={styles.group}
          >
            <SkeletonCard testID="inbox-skeleton-card-1" />
            <SkeletonCard testID="inbox-skeleton-card-2" />
            <SkeletonCard testID="inbox-skeleton-card-3" />
          </View>
        ) : failedFirstLoad ? (
          <ErrorState
            testID="inbox-error"
            message={INBOX_COPY.loadFailed}
            onRetry={() => void controller.retry()}
            retrying={state.refreshing}
          />
        ) : (
          <>
            {state.status === 'error' ? (
              <ErrorState
                testID="inbox-error"
                message={INBOX_COPY.loadFailed}
                onRetry={() => void controller.retry()}
                retrying={state.refreshing}
              />
            ) : null}
            <View style={styles.group} testID="inbox-offers">
              <AppText variant="headline" accessibilityRole="header">
                Offers{state.offers.length > 0 ? ` (${state.offers.length})` : ''}
              </AppText>
              {state.offers.length === 0 ? (
                <EmptyState testID="inbox-empty-offers" message={INBOX_COPY.emptyOffers} />
              ) : (
                state.offers.map((o, i) => (
                  <OfferCard
                    key={o.wo_id}
                    offer={o}
                    variant="offer"
                    onOpen={open}
                    dimmed={offline}
                    actions={
                      <OfferActions
                        woId={o.wo_id}
                        // One brand primary per view: the soonest-expiring offer's Accept.
                        primary={i === 0}
                        accepting={accepting === o.wo_id}
                        disabled={offline || accepting !== null}
                        onAccept={(id) => void accept(id)}
                        onDecline={setDeclining}
                      />
                    }
                  />
                ))
              )}
            </View>
            {state.active.length > 0 ? (
              <View style={styles.group} testID="inbox-active">
                <AppText variant="headline" accessibilityRole="header">
                  Active jobs ({state.active.length})
                </AppText>
                {state.active.map((o) => (
                  <OfferCard
                    key={o.wo_id}
                    offer={o}
                    variant="active"
                    onOpen={open}
                    dimmed={offline}
                  />
                ))}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
      <DeclineSheet
        visible={declining !== null}
        busy={declineBusy}
        onDismiss={() => setDeclining(null)}
        onDecline={(b) => void submitDecline(b)}
      />
      <Toast message={toast} onHide={hideToast} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, gap: 24 },
  group: { gap: 12 },
});
