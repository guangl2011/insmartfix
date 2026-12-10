import {
  COMPLETION_LIMITS,
  toCompletionReport,
  validateCompletion,
  type CompletionErrors,
} from '@insmartfix/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CompletionForm, type CompletionFormHandle } from '@/src/completion/CompletionForm';
import { addPhoto } from '@/src/completion/photos';
import { useCompletionDraft } from '@/src/completion/useCompletionDraft';
import { useFailureCodes } from '@/src/completion/useFailureCodes';
import { useSession } from '@/src/auth';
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
  authRequired: 'Sign in to send your saved report.',
  success: (asset: string) => `Logged. This updates ${asset}'s record and the system's prediction.`,
  photoFailed: "Couldn't add that photo. Try again.",
  resend: 'Already submitted. Retrying the saved report; later edits will not be sent.',
  settingsFailed: "Couldn't open Settings. Open it from your phone's home screen.",
  denied: {
    camera: 'Camera access is off. Turn it on in Settings.',
    library: 'Photo library access is off. Turn it on in Settings.',
  },
} as const;

type Phase = 'editing' | 'submitting' | 'queued' | 'failed' | 'auth' | 'done';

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
  const { user } = useSession();
  const [phase, setPhase] = useState<Phase>('editing');
  const [showErrors, setShowErrors] = useState(false);
  const [busyPhoto, setBusyPhoto] = useState(false);
  const [denied, setDenied] = useState<'camera' | 'library' | null>(null);

  // Success is announced once; the contractor leaves with the button (no timed redirect).
  useEffect(() => {
    if (phase === 'done') {
      AccessibilityInfo.announceForAccessibility?.(
        COMPLETE_COPY.success(detail?.asset.name ?? 'the unit'),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- announce on entering `done` only
  }, [phase]);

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
        // The token was rejected: the saved report is kept for this user and sent after sign-in.
        if (e.type === 'auth_required') setPhase('auth');
      }),
    [q, id],
  );

  /** Where the flow lands after a send attempt (shared by Submit and Retry). */
  const settle = (left: { status: string; lastError?: unknown } | undefined, prev: Phase): Phase =>
    prev === 'done'
      ? prev
      : !left
        ? 'done'
        : left.status === 'dead' || (left.lastError && services.connectivity.isOnline())
          ? // After an auth round-trip an unsuccessful retry keeps the sign-in message.
            prev === 'auth'
            ? 'auth'
            : 'failed'
          : prev === 'auth'
            ? 'auth'
            : 'queued';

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
    setPhase((p) => settle(left, p === 'submitting' ? 'editing' : p));
  };

  const retrySubmit = async () => {
    if (!q || phase === 'submitting') return;
    const prevPhase = phase;
    setPhase('submitting');
    const mine = (await q.queue.list()).filter((i) => i.woId === id);
    // A dead photo (e.g. 413/415) blocks the completion behind it: retry it too. `retry` skips
    // the backoff and resends the SAME body with the SAME key.
    for (const item of mine.filter((i) => i.kind === 'photo_upload' && i.status === 'dead'))
      await q.queue.retry(item.id);
    const left = mine.find((i) => i.kind === 'complete');
    if (left) await q.queue.retry(left.id);
    else await q.queue.flush();
    const again = (await q.queue.list()).find((i) => i.kind === 'complete' && i.woId === id);
    setPhase((p) => (p === 'done' ? p : settle(again, prevPhase)));
  };

  const onAddPhoto = async (source: 'camera' | 'library') => {
    if (!draft || !q || !user) return;
    if (draft.photos.length >= COMPLETION_LIMITS.photosMax) return;
    setBusyPhoto(true);
    setDenied(null);
    try {
      const photo = await addPhoto(services.photos, source, user.user_id);
      if (photo === 'denied') setDenied(source);
      else if (photo) {
        update({ photos: [...draft.photos, { local_id: photo.localId }] });
        q.trackPhoto(id, photo.localId);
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
    // An upload still queued for this file would fail (the file is gone) and block the
    // completion behind it: drop it from the queue.
    void q?.queue.list().then(async (items) => {
      for (const i of items)
        if (i.kind === 'photo_upload' && i.woId === id && i.localId === localId)
          await q.queue.discard(i.id);
    });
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
      {/* One status banner at a time: queued (with actions) wins over the generic offline one. */}
      {phase === 'queued' ? (
        <View testID="complete-queued-box">
          <Banner testID="complete-queued" message={COMPLETE_COPY.queued} />
          <View style={styles.queuedActions}>
            <Button
              label="Retry now"
              testID="complete-queued-retry"
              onPress={() => void retrySubmit()}
            />
            <Button
              label="Back to Inbox"
              variant="quiet"
              testID="complete-queued-inbox"
              onPress={() => router.replace('/inbox')}
            />
          </View>
        </View>
      ) : phase === 'auth' ? (
        <Banner testID="complete-auth" message={COMPLETE_COPY.authRequired} />
      ) : view.status === 'ready' && view.offline && phase !== 'failed' ? (
        <Banner message="You're offline. Your entries are saved on this device." />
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
          {phase === 'failed' ? (
            <View style={styles.failedBox}>
              <ErrorState
                testID="complete-failed"
                message={COMPLETE_COPY.failed}
                onRetry={() => void retrySubmit()}
              />
            </View>
          ) : null}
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
            {phase === 'queued' || phase === 'failed' || phase === 'auth' ? (
              // After the first send the saved report is what gets retried; later edits are not sent.
              <AppText tone="secondary" testID="complete-resend-note">
                {COMPLETE_COPY.resend}
              </AppText>
            ) : null}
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
                denied,
                onOpenSettings: () =>
                  void Linking.openSettings().catch(() => setToast(COMPLETE_COPY.settingsFailed)),
                assetName: detail.asset.name,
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
              accessibilityLabel={
                phase === 'failed' || phase === 'queued' || phase === 'auth'
                  ? 'Retry submit'
                  : undefined
              }
              block
              // A completion that was already sent once must never be re-created: retry the queued item.
              onPress={() =>
                void (phase === 'failed' || phase === 'queued' || phase === 'auth'
                  ? retrySubmit()
                  : submit())
              }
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
  queuedActions: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  failedBox: { paddingHorizontal: 16, paddingTop: 12 },
  bar: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1 },
});
