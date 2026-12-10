import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { OfferCard, useInbox } from '@/src/inbox';
import { TopBar } from '@/src/shell';
import { useTheme } from '@/src/theme';
import { AppText, EmptyState, ErrorState, SkeletonCard } from '@/src/ui';

export const INBOX_COPY = {
  emptyOffers: "No open offers right now. We'll show new dispatch here the moment it arrives.",
  loadFailed: "Couldn't load your jobs",
} as const;

/** Offer Inbox (design §6.2): Offers (soonest deadline first), then Active jobs (latest first). */
export default function InboxScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { state, controller } = useInbox();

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

  return (
    <View testID="inbox-screen" style={styles.flex}>
      <TopBar title="Inbox" />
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
          <View testID="inbox-skeleton" style={styles.group}>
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
            <View style={styles.group} testID="inbox-offers">
              <AppText variant="headline" accessibilityRole="header">
                Offers{state.offers.length > 0 ? ` (${state.offers.length})` : ''}
              </AppText>
              {state.offers.length === 0 ? (
                <EmptyState testID="inbox-empty-offers" message={INBOX_COPY.emptyOffers} />
              ) : (
                state.offers.map((o) => (
                  <OfferCard key={o.wo_id} offer={o} variant="offer" onOpen={open} />
                ))
              )}
            </View>
            {state.active.length > 0 ? (
              <View style={styles.group} testID="inbox-active">
                <AppText variant="headline" accessibilityRole="header">
                  Active jobs ({state.active.length})
                </AppText>
                {state.active.map((o) => (
                  <OfferCard key={o.wo_id} offer={o} variant="active" onOpen={open} />
                ))}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, gap: 24 },
  group: { gap: 12 },
});
