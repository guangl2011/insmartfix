'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COMPLETION_LIMITS, orderFailureCodes, validateCompletion } from '@insmartfix/core';
import type { WorkOrderDetail } from '@insmartfix/contracts';
import {
  Banner,
  COMPLETION_ERROR_IDS,
  CompletionForm,
  Button,
  ErrorState,
  FailureCodePicker,
  PhotoPicker,
  Skeleton,
  StickyActionBar,
  Toast,
} from '@insmartfix/ui-web';
import { PhotoError, preparePhoto, type ImageDeps, type PhotoStore } from '../adapters/photos';
import type { BrowserApiOptions } from '../data/browser';
import { TopBar, useMe, useOnline, useShellPorts } from '../shell';
import { useLiveQueue } from './liveQueue';
import { useSubmit } from './submit';
import { useCompletionDraft } from './useCompletionDraft';
import { useFailureCodes } from './useFailureCodes';
import { usePhotoPreviews } from './usePhotoPreviews';

export const COMPLETION_COPY = {
  title: 'Complete job',
  saved: 'Draft saved on this device.',
  saveFailed: "Couldn't save the draft on this device.",
  restored: 'Restored your draft.',
  hint: 'Saved as you type on this device.',
  offline: "You're offline. Your entries are saved on this device.",
  queued: "Saved — will submit when you're back online.",
  failed: "Couldn't submit — your entry is saved.",
  photoRejected:
    "A photo couldn't be sent. Remove it, then submit again. Your other entries are saved.",
  rejected: "The server couldn't accept this report. Check your entries and submit again.",
  conflict: 'This job was already completed. Nothing more to send.',
  auth: 'Sign in to send your saved report.',
  resend: 'Your report is saved and will be sent as it is, so the form is locked until it goes.',
  invalid: (n: number) => `Fix ${n} ${n === 1 ? 'field' : 'fields'} below.`,
  doneTitle: 'Job logged',
  success: (asset: string) => `Logged. This updates ${asset}'s record and the system's prediction.`,
  photo: {
    type: "That file isn't a photo. Choose a JPEG, PNG or HEIC image.",
    decode: "Couldn't read that photo. Try another one.",
    too_large: 'That photo is too large. Try a smaller one.',
    other: "Couldn't add that photo. Try again.",
  },
} as const;

/**
 * The completion form screen (FR-7.1 to FR-7.7). Drafts autosave locally; "Save draft" only writes
 * and never validates. Submit validates, queues one completion (one Idempotency-Key) and sends it;
 * a failure keeps the form and offers Retry, offline it is queued and sent on reconnect, and a
 * confirmed success clears the draft and leads back to the Inbox.
 */
export function CompletionScreen({
  detail,
  api,
  photoStore,
  imageDeps,
}: {
  detail: WorkOrderDetail;
  /** Tests point the BFF client at a fake. */
  api?: BrowserApiOptions;
  /** Tests replace IndexedDB and the canvas. */
  photoStore?: PhotoStore;
  imageDeps?: ImageDeps;
}) {
  const router = useRouter();
  const me = useMe();
  const online = useOnline();
  const { connectivity } = useShellPorts();
  const isOnline = useCallback(() => connectivity.isOnline(), [connectivity]);
  const toLogin = useCallback(() => router.replace('/login'), [router]);
  const { draft, restored, update, saveNow } = useCompletionDraft(
    me.user_id,
    detail.wo_id,
    me.name,
  );
  const { queue, photos } = useLiveQueue(me.user_id, { api, photos: photoStore });
  const failure = useFailureCodes(detail.asset.subtype, { ...api, onUnauthorized: toLogin });
  const [query, setQuery] = useState('');
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [barHeight, setBarHeight] = useState(0);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [restoredSeen, setRestoredSeen] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const options = useMemo(
    () =>
      orderFailureCodes(failure.codes, detail.predicted_failure_code, detail.asset.subtype, query),
    [failure.codes, detail.predicted_failure_code, detail.asset.subtype, query],
  );

  const sub = useSubmit({
    queue,
    woId: detail.wo_id,
    draft,
    codes: failure.codes,
    isOnline,
    saveNow,
  });
  const { phase } = sub;

  const all = useMemo(
    () => (draft ? validateCompletion(draft, failure.codes).errors : {}),
    [draft, failure.codes],
  );
  const shown = useMemo(
    () =>
      sub.attempted ? all : Object.fromEntries(Object.entries(all).filter(([k]) => touched.has(k))),
    [all, touched, sub.attempted],
  );
  const touch = (field: string) => setTouched((t) => (t.has(field) ? t : new Set(t).add(field)));

  const photoIds = useMemo(() => (draft?.photos ?? []).map((p) => p.local_id), [draft?.photos]);
  const previews = usePhotoPreviews(photos, me.user_id, photoIds);

  async function onSave() {
    setSaving(true);
    const ok = await saveNow();
    setSaving(false);
    setToast(ok ? COMPLETION_COPY.saved : COMPLETION_COPY.saveFailed);
  }

  async function onSubmit() {
    const { invalid } = await sub.submit();
    if (!invalid) return;
    setToast(COMPLETION_COPY.invalid(Object.keys(invalid).length));
    // Errors render on the next paint; then move to the first field that needs attention.
    requestAnimationFrame(() => {
      const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      first?.scrollIntoView?.({ block: 'center' });
      first?.focus?.();
    });
  }

  async function onPickPhoto(file: File) {
    if (!draft || draft.photos.length >= COMPLETION_LIMITS.photosMax) return;
    setPhotoBusy(true);
    setPhotoError(null);
    try {
      const blob = await preparePhoto(file, imageDeps);
      const id = await photos.put(me.user_id, detail.wo_id, blob);
      previews.adopt(id, blob);
      // Built from the latest draft, and capped again here, so quick picks never lose one.
      update((d) =>
        d.photos.length >= COMPLETION_LIMITS.photosMax
          ? {}
          : { photos: [...d.photos, { local_id: id }] },
      );
      // Upload it ahead of the completion (offline: it waits in the queue).
      void queue.enqueuePhoto(detail.wo_id, id).catch(() => {});
    } catch (e) {
      setPhotoError(
        e instanceof PhotoError
          ? COMPLETION_COPY.photo[e.reason === 'empty' ? 'decode' : e.reason] + ` DBG[${e.reason} ${(globalThis as any).__dbg}]`
          : COMPLETION_COPY.photo.other,
      );
    } finally {
      setPhotoBusy(false);
    }
  }

  function onRemovePhoto(id: string) {
    if (!draft) return;
    update((d) => ({ photos: d.photos.filter((p) => p.local_id !== id) }));
    void photos.remove(me.user_id, id).catch(() => {});
    // An upload still queued for this file would fail (the file is gone) and block the
    // completion behind it: drop it from the queue.
    void queue.list().then(async (items) => {
      for (const i of items)
        if (i.kind === 'photo_upload' && i.woId === detail.wo_id && i.localId === id)
          await queue.discard(i.id);
    });
  }

  useEffect(() => {
    if (phase === 'done') titleRef.current?.focus();
  }, [phase]);

  const sent = phase === 'queued' || phase === 'failed' || phase === 'auth';
  const finished = phase === 'done' || phase === 'conflict';
  const toInbox = () => router.replace('/inbox');

  return (
    <>
      <TopBar
        title={COMPLETION_COPY.title}
        leading={
          <Link
            href={`/jobs/${detail.wo_id}`}
            data-testid="completion-back"
            aria-label="Back to the job"
            className="inline-flex min-h-tap min-w-tap items-center text-body-strong text-primary"
          >
            ‹ Back
          </Link>
        }
      />
      <main className="flex flex-col gap-4 p-4 pb-32">
        <Banner
          data-testid="completion-offline"
          // One status at a time: any other banner, error or result replaces the offline line.
          message={
            online || sent || finished || phase === 'rejected' || photoError
              ? null
              : COMPLETION_COPY.offline
          }
        />
        <Banner
          data-testid="completion-queued"
          message={phase === 'queued' ? COMPLETION_COPY.queued : null}
        />
        <Banner
          data-testid="completion-auth"
          message={phase === 'auth' ? COMPLETION_COPY.auth : null}
        />
        {phase === 'queued' || phase === 'auth' ? (
          <div className="flex flex-wrap gap-3">
            {phase === 'auth' ? (
              <Link
                href="/login"
                data-testid="completion-signin"
                className="inline-flex min-h-tap min-w-tap items-center text-body-strong text-primary underline"
              >
                Sign in
              </Link>
            ) : (
              <Button
                variant="secondary"
                data-testid="completion-queued-retry"
                onClick={() => void sub.retry()}
              >
                Retry now
              </Button>
            )}
            {phase === 'auth' ? (
              <Button
                variant="quiet"
                data-testid="completion-discard"
                onClick={() => void sub.discard()}
              >
                Discard saved report
              </Button>
            ) : null}
            <Button variant="quiet" data-testid="completion-queued-inbox" onClick={toInbox}>
              Back to Inbox
            </Button>
          </div>
        ) : null}
        {phase === 'failed' ? (
          <ErrorState
            data-testid="completion-failed"
            message={COMPLETION_COPY.failed}
            onRetry={() => void sub.retry()}
          />
        ) : null}
        {phase === 'photo' ? (
          <ErrorState data-testid="completion-photo" message={COMPLETION_COPY.photoRejected} />
        ) : null}
        {phase === 'rejected' ? (
          <ErrorState
            data-testid="completion-rejected"
            message={COMPLETION_COPY.rejected}
            retryLabel="Submit again"
            onRetry={() => void onSubmit()}
          />
        ) : null}
        {phase === 'done' ? (
          // The page's one h1 is the top bar; this heading takes focus so the result is read first.
          <h2
            ref={titleRef}
            tabIndex={-1}
            data-testid="completion-title"
            className="m-0 text-title text-primary outline-none"
          >
            {COMPLETION_COPY.doneTitle}
          </h2>
        ) : null}
        <div role="status" aria-live="polite" data-testid="completion-result">
          {phase === 'done' ? (
            <p className="m-0 text-headline text-primary" data-testid="completion-success">
              {COMPLETION_COPY.success(detail.asset.name)}
            </p>
          ) : phase === 'conflict' ? (
            <p className="m-0 text-headline text-primary" data-testid="completion-conflict">
              {COMPLETION_COPY.conflict}
            </p>
          ) : null}
        </div>
        {finished ? null : (
          <>
            <p className="m-0 text-body text-secondary" data-testid="completion-job">
              {detail.asset.name} · {detail.site.name}
            </p>
            {sent ? (
              <p className="m-0 text-body text-secondary" data-testid="completion-resend-note">
                {COMPLETION_COPY.resend}
              </p>
            ) : null}
            {draft === null ? (
              <div data-testid="completion-skeleton">
                <p role="status" className="sr-only">
                  Loading your draft
                </p>
                <Skeleton lines={6} />
              </div>
            ) : (
              <div ref={formRef} className="flex flex-col gap-4">
                <CompletionForm
                  draft={draft}
                  errors={shown}
                  onChange={update}
                  onBlurField={touch}
                  disabled={phase === 'submitting' || sent}
                  photos={
                    <PhotoPicker
                      photos={draft.photos.map((p) => ({
                        id: p.local_id,
                        previewUrl: previews.urls[p.local_id],
                      }))}
                      max={COMPLETION_LIMITS.photosMax}
                      busy={photoBusy}
                      error={photoError ?? shown.photos?.message ?? null}
                      assetName={detail.asset.name}
                      onPick={(f) => void onPickPhoto(f)}
                      onRemove={onRemovePhoto}
                      disabled={phase === 'submitting' || photoBusy || sent}
                    />
                  }
                  picker={
                    <FailureCodePicker
                      options={options}
                      value={draft.failure_code}
                      query={query}
                      onQuery={setQuery}
                      onSelect={(code) => {
                        update({ failure_code: code });
                        touch('failure_code');
                      }}
                      loading={failure.status === 'loading'}
                      failed={failure.status === 'error'}
                      onRetry={failure.retry}
                      invalid={!!shown.failure_code}
                      describedBy={
                        shown.failure_code ? COMPLETION_ERROR_IDS.failureCode : undefined
                      }
                      offline={!online}
                      onUseTyped={(code) => {
                        update({ failure_code: code });
                        touch('failure_code');
                      }}
                    />
                  }
                />
              </div>
            )}
          </>
        )}
      </main>
      <StickyActionBar
        onHeight={setBarHeight}
        label={finished ? 'Back to Inbox' : sent ? 'Retry submit' : 'Submit'}
        busy={phase === 'submitting'}
        busyLabel="Submitting…"
        disabled={!finished && (draft === null || photoBusy)}
        hint={finished ? undefined : COMPLETION_COPY.hint}
        onPrimary={finished ? toInbox : () => void (sent ? sub.retry() : onSubmit())}
        secondary={
          finished ? undefined : (
            <Button
              variant="secondary"
              data-testid="save-draft"
              busy={saving}
              busyLabel="Saving…"
              disabled={draft === null || phase === 'submitting' || sent}
              onClick={() => void onSave()}
            >
              Save draft
            </Button>
          )
        }
      />
      <Toast
        message={toast ?? (restored && !restoredSeen ? COMPLETION_COPY.restored : null)}
        onHide={() => {
          // The restored notice counts as seen only once it was the message that was shown.
          if (toast === null) setRestoredSeen(true);
          setToast(null);
        }}
        bottomOffsetPx={barHeight}
      />
    </>
  );
}
