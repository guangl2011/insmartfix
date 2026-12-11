'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { orderFailureCodes, validateCompletion } from '@insmartfix/core';
import type { WorkOrderDetail } from '@insmartfix/contracts';
import {
  Banner,
  COMPLETION_ERROR_IDS,
  CompletionForm,
  FailureCodePicker,
  Skeleton,
  StickyActionBar,
  Toast,
} from '@insmartfix/ui-web';
import type { BrowserApiOptions } from '../data/browser';
import { TopBar, useMe, useOnline } from '../shell';
import { useCompletionDraft } from './useCompletionDraft';
import { useFailureCodes } from './useFailureCodes';

export const COMPLETION_COPY = {
  title: 'Complete job',
  saved: 'Draft saved on this device.',
  saveFailed: "Couldn't save the draft on this device.",
  restored: 'Restored your draft.',
  hint: 'Saved as you type on this device.',
  offline: "You're offline. Your entries are saved on this device.",
} as const;

/**
 * The completion form screen (FR-7.1, FR-7.2). Drafts autosave locally; "Save draft" only writes
 * and never validates, so a half-filled form is never blocked. Errors show for a field once it has
 * been left, so typing is never nagged.
 */
export function CompletionScreen({
  detail,
  api,
}: {
  detail: WorkOrderDetail;
  /** Tests point the BFF client at a fake. */
  api?: BrowserApiOptions;
}) {
  const router = useRouter();
  const me = useMe();
  const online = useOnline();
  const toLogin = useCallback(() => router.replace('/login'), [router]);
  const { draft, restored, update, saveNow } = useCompletionDraft(
    me.user_id,
    detail.wo_id,
    me.name,
  );
  const failure = useFailureCodes(detail.asset.subtype, { ...api, onUnauthorized: toLogin });
  const [query, setQuery] = useState('');
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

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
    () => Object.fromEntries(Object.entries(all).filter(([k]) => touched.has(k))),
    [all, touched],
  );
  const touch = (field: string) => setTouched((t) => (t.has(field) ? t : new Set(t).add(field)));

  async function onSave() {
    setSaving(true);
    const ok = await saveNow();
    setSaving(false);
    setToast(ok ? COMPLETION_COPY.saved : COMPLETION_COPY.saveFailed);
  }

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
          message={online ? null : COMPLETION_COPY.offline}
        />
        <p className="m-0 text-body text-secondary" data-testid="completion-job">
          {detail.asset.name} · {detail.site.name}
        </p>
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
                  describedBy={shown.failure_code ? COMPLETION_ERROR_IDS.failureCode : undefined}
                  offline={!online}
                  onUseTyped={(code) => {
                    update({ failure_code: code });
                    touch('failure_code');
                  }}
                />
              }
            />
          </>
        )}
      </main>
      <StickyActionBar
        label="Save draft"
        busy={saving}
        busyLabel="Saving…"
        disabled={draft === null}
        hint={COMPLETION_COPY.hint}
        onPrimary={() => void onSave()}
      />
      <Toast message={toast} onHide={() => setToast(null)} />
    </>
  );
}
