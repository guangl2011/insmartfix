'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, Sheet, StatusChip, StickyActionBar } from '@insmartfix/ui-web';
import type { BrowserApiOptions } from '../data/browser';
import { getDraftStore } from '../completion/draftStore';
import { queuedCompletionWoIds } from '../completion/liveQueue';
import { TopBar, useMe, useOnline } from '../shell';
import { signOut } from './signOut';

/** Same wording as the mobile Account screen (M5-T10). */
export const ACCOUNT_COPY = {
  signOut: 'Sign out',
  confirmTitle: 'Sign out?',
  confirmBody: 'You will need to sign in again.',
  unsent: (n: number) =>
    n === 1
      ? 'You have 1 unsent job report on this device. Signing out will delete it.'
      : `You have ${n} unsent job reports on this device. Signing out will delete them.`,
  unsentUnknown: "We couldn't check for unsent job reports. Signing out may delete them.",
  fallbackName: 'Signed in',
  /** Web only: the cookie can only be cleared by the server, so Sign out needs a connection. */
  offline: "You're offline. Connect to sign out.",
  failed: "Couldn't sign out. Check your connection and try again.",
} as const;

/** A raw UUID is noise on a phone: keep the first 8 characters. Short ids (C-204) are shown whole. */
const shortId = (id: string) => (id.length > 12 ? `${id.slice(0, 8)}…` : id);

export const DEFAULT_SUPPORT_URL = 'https://insmart.ai/support';

/** `NEXT_PUBLIC_SUPPORT_URL` when it is an https URL, else the default (placeholder until product confirms). */
export function resolveSupportUrl(raw: string | undefined = process.env.NEXT_PUBLIC_SUPPORT_URL) {
  try {
    const u = new URL(raw ?? '');
    return u.protocol === 'https:' ? u.toString() : DEFAULT_SUPPORT_URL;
  } catch {
    return DEFAULT_SUPPORT_URL;
  }
}

export interface AccountViewProps {
  api?: BrowserApiOptions;
  supportUrl?: string;
}

/**
 * Account (design §6.7, FR-8.1): who is signed in, support, Sign out. The identity comes from the
 * layout's `GET /me`, which the client already holds, so the card works offline. Sign out sits in the
 * sticky bar as a neutral action (design §7.1: never the brand primary) and asks first, warning about unsent job reports (core `listUnsent`).
 */
export function AccountView({ api, supportUrl = resolveSupportUrl() }: AccountViewProps) {
  const router = useRouter();
  const me = useMe();
  const online = useOnline();
  const [confirming, setConfirming] = useState(false);
  // null = still counting; 'unknown' = the count failed (never treated as zero).
  const [unsent, setUnsent] = useState<number | 'unknown' | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const userId = me.user_id;

  useEffect(() => {
    if (!confirming) return;
    let live = true;
    // A report is unsent while its draft exists or its completion is still queued; a queued
    // report keeps its draft until the server confirms, so count each job once.
    Promise.all([getDraftStore().listUnsent(userId), queuedCompletionWoIds(userId)]).then(
      ([drafts, queued]) =>
        live && setUnsent(new Set([...drafts.map((d) => d.woId), ...queued]).size),
      () => live && setUnsent('unknown'),
    );
    return () => {
      live = false;
    };
  }, [confirming, userId]);

  const close = () => {
    setConfirming(false);
    setUnsent(null);
    setFailed(false);
  };

  const confirm = async () => {
    if (unsent === null || busy) return;
    setBusy(true);
    setFailed(false);
    const result = await signOut(userId, api);
    if (!result.ok) {
      setBusy(false);
      setFailed(true);
      return;
    }
    // A failed wipe outranks a missed revocation; either way the user is told on /login.
    const notice = !result.wiped
      ? '?notice=wipe-failed'
      : !result.revoked
        ? '?notice=not-revoked'
        : '';
    router.replace(`/login${notice}`);
    router.refresh();
  };

  return (
    <>
      <TopBar title="Account" />
      <main className="flex flex-1 flex-col gap-4 p-4">
        <section
          aria-label="Your details"
          className="flex flex-col gap-2 rounded-lg border border-border bg-surface-2 p-4"
        >
          <p data-testid="account-name" className="m-0 text-title text-primary">
            {me.name || ACCOUNT_COPY.fallbackName}
          </p>
          {me.company ? (
            <p data-testid="account-company" className="m-0 text-body text-secondary">
              {me.company}
            </p>
          ) : null}
          {me.contractor_id ? (
            <StatusChip
              data-testid="account-badge"
              className="self-start"
              label={`Contractor ID ${shortId(me.contractor_id)}`}
            />
          ) : null}
        </section>
        <a
          href={supportUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-button items-center justify-center rounded-lg border border-border-input bg-surface-2 px-5 text-action text-primary"
        >
          Support
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </main>
      <StickyActionBar
        label={ACCOUNT_COPY.signOut}
        tone="neutral"
        disabled={!online}
        hint={online ? undefined : ACCOUNT_COPY.offline}
        onPrimary={() => setConfirming(true)}
      />
      <Sheet open={confirming} title={ACCOUNT_COPY.confirmTitle} onDismiss={() => !busy && close()}>
        <p className="m-0 text-body text-primary">{ACCOUNT_COPY.confirmBody}</p>
        {unsent === 'unknown' ? (
          <p data-testid="signout-unsent-unknown" className="m-0 text-body-strong text-primary">
            {ACCOUNT_COPY.unsentUnknown}
          </p>
        ) : typeof unsent === 'number' && unsent > 0 ? (
          <p data-testid="signout-unsent" className="m-0 text-body-strong text-primary">
            {ACCOUNT_COPY.unsent(unsent)}
          </p>
        ) : null}
        {failed ? (
          <p role="alert" className="m-0 text-body-strong text-primary">
            {ACCOUNT_COPY.failed}
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button variant="quiet" data-testid="signout-cancel" disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button
            data-testid="signout-confirm"
            // Disabled until the unsent-draft count settles, so the warning can't be skipped.
            disabled={unsent === null || !online}
            busy={busy}
            onClick={() => void confirm()}
          >
            {failed ? 'Retry' : ACCOUNT_COPY.signOut}
          </Button>
        </div>
      </Sheet>
    </>
  );
}
