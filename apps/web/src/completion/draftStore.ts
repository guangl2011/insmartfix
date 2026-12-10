import { createDraftStore, type CompletionDraft, type DraftStore } from '@insmartfix/core';
import { createLocalStorage } from '../adapters';

let store: DraftStore<CompletionDraft> | null = null;

/**
 * The one draft store for this tab: every screen shares it, so a pending autosave is visible to
 * the sign-out wipe (M4-T11) no matter which screen wrote it.
 */
export function getDraftStore(): DraftStore<CompletionDraft> {
  store ??= createDraftStore<CompletionDraft>(createLocalStorage());
  return store;
}

/** Sign-out (FR-8.1): removes the user's stored drafts AND drops their pending in-memory saves. */
export async function wipeDraftsForUser(userId: string): Promise<void> {
  await getDraftStore().clearAllForUser(userId);
}

/** Tests only: a fresh store over a fresh storage. */
export function resetDraftStoreForTests(next: DraftStore<CompletionDraft> | null = null): void {
  store = next;
}
