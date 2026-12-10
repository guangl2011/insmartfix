import type { CompletionErrors } from '@insmartfix/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CompletionForm, type CompletionFormHandle } from '@/src/completion/CompletionForm';
import { useCompletionDraft } from '@/src/completion/useCompletionDraft';
import { useFailureCodes } from '@/src/completion/useFailureCodes';
import { useWorkOrder } from '@/src/detail/useWorkOrder';
import { TopBar } from '@/src/shell';
import { useTheme } from '@/src/theme';
import { AppText, Banner, Button, EmptyState, ErrorState, Skeleton, Toast } from '@/src/ui';

export const COMPLETE_COPY = {
  saved: 'Draft saved on this device.',
  restored: 'Restored your draft.',
  invalid: (n: number) => `Fix ${n} ${n === 1 ? 'field' : 'fields'} below.`,
  loadFailed: "Couldn't load this job",
  gone: 'This job is no longer available.',
} as const;

/** No field errors until Submit validates (M5-T9). */
const NO_ERRORS: CompletionErrors = {};

/** Completion form (design §6.6, FR-7.1, FR-7.2). Submit and the offline queue arrive in M5-T9. */
export default function CompleteScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { view, retry, retrying } = useWorkOrder(id);
  const { draft, restored, update, flush } = useCompletionDraft(id);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const form = useRef<CompletionFormHandle>(null);
  const detail = view.status === 'ready' ? view.detail : null;
  const { codes, offline: codesOffline } = useFailureCodes(detail?.asset.subtype);
  const [toast, setToast] = useState<string | null>(null);
  // One-time notice when a saved draft was found on open (shown until it times out).
  const [restoredSeen, setRestoredSeen] = useState(false);
  const hideToast = useCallback(() => {
    setToast(null);
    setRestoredSeen(true);
  }, []);

  // "Save draft" never validates: the draft already autosaves. Validation belongs to Submit (M5-T9).
  const saveDraft = async () => {
    await flush().catch(() => {});
    setToast(COMPLETE_COPY.saved);
  };

  return (
    <KeyboardAvoidingView
      testID="complete-screen"
      style={[styles.flex, { backgroundColor: theme.colors.surface0 }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <TopBar
        title="Complete job"
        leading={
          <Button
            label="‹ Back"
            variant="quiet"
            testID="complete-back"
            accessibilityLabel="Back to the job"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/inbox'))}
          />
        }
      />
      {view.status === 'ready' && view.offline ? (
        <Banner message="You're offline. Your entries are saved on this device." />
      ) : null}
      {view.status === 'gone' ? (
        <View style={styles.content}>
          <EmptyState
            testID="complete-gone"
            message={COMPLETE_COPY.gone}
            action={
              <Button
                testID="complete-gone-back"
                label="Back to inbox"
                onPress={() => router.replace('/inbox')}
              />
            }
          />
        </View>
      ) : view.status === 'error' ? (
        <View style={styles.content}>
          <ErrorState
            testID="complete-error"
            message={COMPLETE_COPY.loadFailed}
            onRetry={() => void retry()}
            retrying={retrying}
          />
        </View>
      ) : !draft || !detail ? (
        <View style={styles.content} testID="complete-skeleton">
          <Skeleton lines={5} />
          <Skeleton lines={5} />
        </View>
      ) : (
        <>
          <ScrollView
            ref={scroll}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[styles.content, { paddingBottom: 24 }]}
          >
            <AppText tone="secondary">
              {detail.asset.name} · {detail.symptom}
            </AppText>
            <AppText tone="secondary" testID="draft-saved-line">
              {COMPLETE_COPY.saved}
            </AppText>
            <CompletionForm
              ref={form}
              scrollToY={(y) => scroll.current?.scrollTo({ y, animated: true })}
              offline={codesOffline}
              draft={draft}
              errors={NO_ERRORS}
              codes={codes}
              subtype={detail.asset.subtype}
              predicted={detail.predicted_failure_code}
              onChange={update}
            />
          </ScrollView>
          <View
            style={[
              styles.bar,
              {
                backgroundColor: theme.colors.surface2,
                borderTopColor: theme.colors.border,
                paddingBottom: 12 + insets.bottom,
              },
            ]}
          >
            <Button variant="primary" label="Save draft" block onPress={() => void saveDraft()} />
          </View>
        </>
      )}
      <Toast
        message={toast ?? (restored && !restoredSeen ? COMPLETE_COPY.restored : null)}
        onHide={hideToast}
        testID="complete-toast"
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, gap: 16 },
  bar: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1 },
});
