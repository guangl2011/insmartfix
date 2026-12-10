import { toCompletionReport, validateCompletion, type CompletionErrors } from '@insmartfix/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CompletionForm, type CompletionFormHandle } from '@/src/completion/CompletionForm';
import { addPhoto } from '@/src/completion/photos';
import { useCompletionDraft } from '@/src/completion/useCompletionDraft';
import { useFailureCodes } from '@/src/completion/useFailureCodes';
import { useServices } from '@/src/data';
import { useWorkOrder } from '@/src/detail/useWorkOrder';
import { useQueue } from '@/src/queue/QueueProvider';
import { TopBar } from '@/src/shell';
import { useTheme } from '@/src/theme';
import { AppText, Banner, Button, EmptyState, ErrorState, Skeleton, Toast } from '@/src/ui';

export const COMPLETE_COPY = {
  saved: 'Draft saved on this device.',
  restored: 'Restored your draft.',
  invalid: (n: number) => `Fix ${n} ${n === 1 ? 'field' : 'fields'} below.`,
  loadFailed: "Couldn't load this job",
  gone: 'This job is no longer available.',
  failed: "Couldn't submit. Your entry is saved on this device.",
  queued: "Saved. We'll send it when you're back online.",
  success: (asset: string) => `Logged. This updates ${asset}'s record and the system's prediction.`,
  photoFailed: "Couldn't add that photo. Try again.",
} as const;

type Phase = 'editing' | 'submitting' | 'queued' | 'failed' | 'done';

/** Completion form + submit (design §6.6, FR-7.1–7.7): validate, queue (offline-safe), send, success. */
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

  const services = useServices();
  const q = useQueue();
  const [phase, setPhase] = useState<Phase>('editing');
  const [showErrors, setShowErrors] = useState(false);
  const [busyPhoto, setBusyPhoto] = useState(false);

  // After the success copy, go back to the Inbox (never a dead end, design §6.6).
  useEffect(() => {
    if (phase !== 'done') return;
    const h = services.clock.setTimeout(() => router.replace('/inbox'), 2500);
    return () => services.clock.clearTimeout(h);
  }, [phase, services.clock]);

  const errors = useMemo<CompletionErrors>(
    () => (draft && showErrors ? validateCompletion(draft, codes).errors : {}),
    [draft, showErrors, codes],
  );

  // The server confirmed this job's completion (possibly after a flush that ran later, offline).
  useEffect(
    () =>
      q?.queue.subscribe((e) => {
        if (e.type === 'completed' && e.woId === id) setPhase('done');
        if (e.type === 'dead' && e.item.woId === id) setPhase('failed');
      }),
    [q, id],
  );

  const submit = async () => {
    if (!draft || !q || phase === 'submitting') return;
    setShowErrors(true);
    await flush().catch(() => {});
    const result = validateCompletion(draft, codes);
    if (!result.valid) {
      setToast(COMPLETE_COPY.invalid(Object.keys(result.errors).length));
      form.current?.focusFirstError(result.errors);
      return;
    }
    setPhase('submitting');
    // The body is built (and its Idempotency-Key fixed) once, here; every retry resends it.
    const { photo_ids: _ids, ...report } = toCompletionReport(draft, []);
    void _ids;
    await q.queue.enqueueCompletion(id, report, draft.photos);
    await q.queue.flush();
    const left = (await q.queue.list()).find((i) => i.kind === 'complete' && i.woId === id);
    setPhase((p) =>
      p === 'done'
        ? p
        : !left
          ? 'done'
          : left.status === 'dead' || (left.lastError && services.connectivity.isOnline())
            ? 'failed'
            : 'queued',
    );
  };

  const retrySubmit = async () => {
    if (!q || phase === 'submitting') return;
    setPhase('submitting');
    const left = (await q.queue.list()).find((i) => i.kind === 'complete' && i.woId === id);
    // `retry` skips the backoff wait and resends the SAME body with the SAME key.
    if (left) await q.queue.retry(left.id);
    else await q.queue.flush();
    const again = (await q.queue.list()).find((i) => i.kind === 'complete' && i.woId === id);
    setPhase((p) => (p === 'done' ? p : !again ? 'done' : 'failed'));
  };

  const onAddPhoto = async (source: 'camera' | 'library') => {
    if (!draft || !q) return;
    setBusyPhoto(true);
    try {
      const photo = await addPhoto(services.photos, source);
      if (photo) {
        update({ photos: [...draft.photos, { local_id: photo.localId }] });
        // Upload it ahead of the completion (offline: it waits in the queue).
        void q.queue.enqueuePhoto(id, photo.localId);
      }
    } catch {
      setToast(COMPLETE_COPY.photoFailed);
    } finally {
      setBusyPhoto(false);
    }
  };
  const onRemovePhoto = (localId: string) => {
    if (!draft) return;
    update({ photos: draft.photos.filter((p) => p.local_id !== localId) });
    void services.photos.remove(localId).catch(() => {});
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
      {phase === 'queued' ? (
        <Banner testID="complete-queued" message={COMPLETE_COPY.queued} />
      ) : null}
      {phase === 'failed' ? (
        <View style={styles.content}>
          <ErrorState
            testID="complete-failed"
            message={COMPLETE_COPY.failed}
            onRetry={() => void retrySubmit()}
          />
        </View>
      ) : null}
      {phase === 'done' ? (
        <View style={styles.content} testID="complete-done">
          <AppText variant="title" accessibilityRole="header">
            Job logged
          </AppText>
          <AppText testID="complete-success">
            {COMPLETE_COPY.success(detail?.asset.name ?? 'the unit')}
          </AppText>
          <Button
            variant="primary"
            label="Back to Inbox"
            block
            onPress={() => router.replace('/inbox')}
          />
        </View>
      ) : view.status === 'gone' ? (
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
              errors={errors}
              codes={codes}
              subtype={detail.asset.subtype}
              predicted={detail.predicted_failure_code}
              onChange={update}
              photos={{
                busy: busyPhoto,
                onAdd: (src) => void onAddPhoto(src),
                onRemove: onRemovePhoto,
              }}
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
              label={phase === 'submitting' ? 'Submitting…' : 'Submit'}
              busy={phase === 'submitting'}
              block
              onPress={() => void (phase === 'failed' ? retrySubmit() : submit())}
            />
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
