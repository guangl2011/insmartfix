import { validateCompletion } from '@insmartfix/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CompletionForm } from '@/src/completion/CompletionForm';
import { useCompletionDraft } from '@/src/completion/useCompletionDraft';
import { useFailureCodes } from '@/src/completion/useFailureCodes';
import { useWorkOrder } from '@/src/detail/useWorkOrder';
import { TopBar } from '@/src/shell';
import { useTheme } from '@/src/theme';
import { AppText, Banner, Button, ErrorState, Skeleton, Toast } from '@/src/ui';

export const COMPLETE_COPY = {
  saved: 'Draft saved on this device.',
  invalid: 'Fix the highlighted fields.',
  loadFailed: "Couldn't load this job",
} as const;

/** Completion form (design §6.6, FR-7.1, FR-7.2). Submit and the offline queue arrive in M5-T9. */
export default function CompleteScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { view, retry, retrying } = useWorkOrder(id);
  const { draft, update, flush } = useCompletionDraft(id);
  const detail = view.status === 'ready' ? view.detail : null;
  const { codes } = useFailureCodes(detail?.asset.subtype);
  const [showErrors, setShowErrors] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const hideToast = useCallback(() => setToast(null), []);

  const errors = useMemo(
    () => (draft && showErrors ? validateCompletion(draft, codes).errors : {}),
    [draft, showErrors, codes],
  );

  const submit = async () => {
    if (!draft) return;
    setShowErrors(true);
    await flush();
    const result = validateCompletion(draft, codes);
    if (!result.valid) return setToast(COMPLETE_COPY.invalid);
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
      {view.status === 'error' || view.status === 'gone' ? (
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
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[styles.content, { paddingBottom: 24 }]}
          >
            <AppText tone="secondary">
              {detail.asset.name} · {detail.symptom}
            </AppText>
            <CompletionForm
              draft={draft}
              errors={errors}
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
            <Button
              variant="primary"
              label="Submit"
              block

              onPress={() => void submit()}
            />
          </View>
        </>
      )}
      <Toast message={toast} onHide={hideToast} testID="complete-toast" />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, gap: 16 },
  bar: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1 },
});
