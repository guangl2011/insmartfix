'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  COMPLETION_LIMITS,
  orderFailureCodes,
  toCompletionReport,
  validateCompletion,
} from '@insmartfix/core';
import type { WorkOrderDetail } from '@insmartfix/contracts';
import {
  Banner,
  COMPLETION_ERROR_IDS,
  CompletionForm,
  ErrorState,
  FailureCodePicker,
  PhotoPicker,
  Button,
  Skeleton,
  StickyActionBar,
  Toast,
} from '@insmartfix/ui-web';
import type { ImageCodec } from '../adapters';
import type { BrowserApiOptions } from '../data/browser';
import { useQueue, useQueueItems } from '../queue';
import { TopBar, useMe, useOnline } from '../shell';
import { useCompletionDraft } from './useCompletionDraft';
import { useFailureCodes } from './useFailureCodes';
import { usePhotos } from './usePhotos';

export const COMPLETION_COPY = {
  title: 'Complete job',
  saved: 'Draft saved on this device.',
  saveFailed: "Couldn't save the draft on this device.",
  restored: 'Restored your draft.',
  hint: 'Saved as you type on this device.',
  offline: "You're offline. Your entries are saved on this device.",
  invalid: (n: number) => `Fix ${n} ${n === 1 ? 'field' : 'fields'} below.`,
  failed: "Couldn't submit. Your entry is saved on this device.",
  queued: "Saved. We'll send it when you're back online.",
  authRequired: 'Sign in to send your saved report.',
  resend: 'Already submitted. Retrying the saved report; later edits will not be sent.',
  doneTitle: 'Job logged',
  success: (asset: string) => `Logged. This updates ${asset}'s record and the system's prediction.`,
  submitFailedToast: "Couldn't submit. Your entry is saved on this device.",
} as const;

type Phase = 'editing' | 'submitting' | 'queued' | 'failed' | 'auth' | 'done';

/**
 * The completion screen (FR-7.1 to FR-7.7). Drafts autosave locally; "Save draft" only writes and
 * never validates. Submit validates every field, then queues the completion (offline-safe) and
 * sends it. A completion that was sent once is retried from the queue with its one
 * Idempotency-Key, so a second Submit can never create a second record. The form and the Submit
 * bar stay mounted in every state, and Submit is the retry in the queued, failed and auth states.
 */
export function CompletionScreen({
  detail,
  api,
  codec,
}: {
  detail: WorkOrderDetail;
  /** Tests point the BFF client at a fake. */
  api?: BrowserApiOptions;
  codec?: ImageCodec;
}) {
  const router = useRouter();
  const me = useMe();
  const online = useOnline();
  const q = useQueue();
  const items = useQueueItems();
  const toLogin = useCallback(() => router.replace('/login'), [router]);
  const { draft, restored, update, saveNow } = useCompletionDraft(
    me.user_id,
    detail.wo_id,
    me.name,
  );
  const failure = useFailureCodes(detail.asset.subtype, { ...api, onUnauthorized: toLogin });
  const photos = usePhotos(
    detail.wo_id,
    draft?.photos ?? null,
    (fn) => update((d) => ({ photos: fn(d.photos) })),
    codec,
  );
  const [query, setQuery] = useState('');
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [auth, setAuth] = useState(false);
  const lock = useRef(false);
  const formRef = useRef<HTMLDivElement>(null);

  // The server confirmed this job's completion (possibly after a flush that ran later, offline).
  useEffect(
    () =>
      q?.queue.subscribe((e) => {
        if (e.type === 'completed' && e.woId === detail.wo_id) setDone(true);
        // The session was rejected: the saved report is kept for this user and sent after sign-in.
        if (e.type === 'auth_required') setAuth(true);
      }),
    [q, detail.wo_id],
  );

  const mine = items.find((i) => i.kind === 'complete' && i.woId === detail.wo_id);
  const deadPhoto = items.some(
    (i) => i.kind === 'photo_upload' && i.woId === detail.wo_id && i.status === 'dead',
  );
  const phase: Phase = done
    ? 'done'
    : submitting
      ? 'submitting'
      : auth && (mine || deadPhoto)
        ? 'auth'
        : mine
          ? mine.status === 'dead' || (mine.lastError && online)
            ? 'failed'
            : 'queued'
          : 'editing';
  const sent = phase === 'queued' || phase === 'failed' || phase === 'auth';

  const options = useMemo(
    () =>
      orderFailureCodes(failure.codes, detail.predicted_failure_code, detail.asset.subtype, query),
    [failure.codes, detail.predicted_failure_code, detail.asset.subtype, query],
  );

  const all = useMemo(
    () => (draft ? validateCompletion(draft, failure.codes).errors : {}),
    [draft, failure.codes],
  );
  const shown = useMemo(
    () => (showAll ? all : Object.fromEntries(Object.entries(all).filter(([k]) => touched.has(k)))),
    [all, touched, showAll],
  );
  const touch = (field: string) => setTouched((t) => (t.has(field) ? t : new Set(t).add(field)));

  async function onSave() {
    setSaving(true);
    const ok = await saveNow();
    setSaving(false);
    setToast(ok ? COMPLETION_COPY.saved : COMPLETION_COPY.saveFailed);
  }

  /** Focuses the first invalid field (a radio group focuses its first radio). */
  function focusFirstError() {
    requestAnimationFrame(() => {
      const el = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      (el?.getAttribute('role') === 'radiogroup'
        ? el.querySelector<HTMLElement>('[role="radio"]')
        : el
      )?.focus();
    });
  }

  async function submit() {
    if (!draft || !q || lock.current) return;
    lock.current = true;
    try {
      setShowAll(true);
      await saveNow();
      const result = validateCompletion(draft, failure.codes);
      if (!result.valid) {
        setToast(COMPLETION_COPY.invalid(Object.keys(result.errors).length));
        focusFirstError();
        return;
      }
      setSubmitting(true);
      // The body is built (and its Idempotency-Key fixed) once, here; every retry resends it. The
      // technician is the contractor's own free text (FR-7.1); who the record belongs to is decided
      // by the server from the session, never by anything in this body.
      const { photo_ids: _ids, ...report } = toCompletionReport(draft, []);
      void _ids;
      await q.queue.enqueueCompletion(detail.wo_id, report, draft.photos);
      await q.queue.flush();
    } catch {
      setToast(COMPLETION_COPY.submitFailedToast);
    } finally {
      setSubmitting(false);
      lock.current = false;
    }
  }

  async function retry() {
    if (!q || lock.current) return;
    lock.current = true;
    setSubmitting(true);
    try {
      const list = (await q.queue.list()).filter((i) => i.woId === detail.wo_id);
      // A dead photo (e.g. 413/415) blocks the completion behind it: retry it too. `retry` skips
      // the backoff and resends the SAME body with the SAME key.
      for (const p of list.filter((i) => i.kind === 'photo_upload' && i.status === 'dead'))
        await q.queue.retry(p.id);
      const c = list.find((i) => i.kind === 'complete');
      if (c) await q.queue.retry(c.id);
      else await q.queue.flush();
      setAuth(false);
    } catch {
      setToast(COMPLETION_COPY.submitFailedToast);
    } finally {
      setSubmitting(false);
      lock.current = false;
    }
  }

  const back = (
    <Link
      href={`/jobs/${detail.wo_id}`}
      data-testid="completion-back"
      aria-label="Back to the job"
      className="inline-flex min-h-tap min-w-tap items-center text-body-strong text-primary"
    >
      ‹ Back
    </Link>
  );

  return (
    <>
      <TopBar title={COMPLETION_COPY.title} leading={back} />
      <main className="flex flex-col gap-4 p-4 pb-40">
        <Banner
          data-testid="completion-offline"
          message={online ? null : COMPLETION_COPY.offline}
        />
        {phase === 'done' ? (
          <section data-testid="complete-done" className="flex flex-col gap-3">
            <h2 className="m-0 text-title text-primary">{COMPLETION_COPY.doneTitle}</h2>
            <p role="status" data-testid="complete-success" className="m-0 text-body text-primary">
              {COMPLETION_COPY.success(detail.asset.name)}
            </p>
          </section>
        ) : (
          <>
            <p className="m-0 text-body text-secondary" data-testid="completion-job">
              {detail.asset.name} · {detail.site.name}
            </p>
            <Banner
              data-testid="complete-queued"
              message={phase === 'queued' ? COMPLETION_COPY.queued : null}
            />
            {phase === 'auth' ? (
              <div data-testid="complete-auth" className="flex flex-col gap-2">
                <p role="status" className="m-0 text-body text-primary">
                  {COMPLETION_COPY.authRequired}
                </p>
                <a
                  href="/login"
                  className="inline-flex min-h-tap items-center text-body-strong text-brand-text"
                >
                  Sign in
                </a>
              </div>
            ) : null}
            {phase === 'failed' ? (
              <ErrorState
                data-testid="complete-failed"
                message={COMPLETION_COPY.failed}
                onRetry={() => void retry()}
              />
            ) : null}
            {draft === null ? (
              <div data-testid="completion-skeleton">
                <p role="status" className="sr-only">
                  Loading your draft
                </p>
                <Skeleton lines={6} />
              </div>
            ) : (
              <>
                <Banner
                  data-testid="draft-restored"
                  message={restored ? COMPLETION_COPY.restored : null}
                />
                {sent ? (
                  // After the first send the saved report is what gets retried; later edits are not sent.
                  <p data-testid="complete-resend-note" className="m-0 text-body text-secondary">
                    {COMPLETION_COPY.resend}
                  </p>
                ) : null}
                <div ref={formRef}>
                  <CompletionForm
                    draft={draft}
                    errors={shown}
                    onChange={update}
                    onBlurField={touch}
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
                    photos={
                      <PhotoPicker
                        photos={draft.photos.flatMap((p) =>
                          photos.urls[p.local_id]
                            ? [{ id: p.local_id, url: photos.urls[p.local_id]! }]
                            : [],
                        )}
                        max={COMPLETION_LIMITS.photosMax}
                        onAdd={(f) => void photos.add(f)}
                        onRemove={photos.remove}
                        busy={photos.busy}
                        error={photos.error}
                        assetName={detail.asset.name}
                      />
                    }
                  />
                </div>
              </>
            )}
          </>
        )}
      </main>
      {phase === 'done' ? (
        <StickyActionBar label="Back to inbox" onPrimary={() => router.replace('/inbox')} />
      ) : (
        <StickyActionBar
          label={phase === 'submitting' ? 'Submitting…' : 'Submit'}
          ariaLabel={sent ? 'Retry submit' : undefined}
          busy={phase === 'submitting'}
          disabled={draft === null}
          hint={COMPLETION_COPY.hint}
          onPrimary={() => void (sent ? retry() : submit())}
          secondary={
            <Button
              variant="quiet"
              data-testid="save-draft"
              busy={saving}
              busyLabel="Saving…"
              disabled={draft === null || phase === 'submitting'}
              onClick={() => void onSave()}
            >
              Save draft
            </Button>
          }
        />
      )}
      <Toast message={toast} onHide={() => setToast(null)} />
    </>
  );
}
