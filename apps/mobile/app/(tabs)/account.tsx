import { useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { useSession } from '@/src/auth';
import { countUnsentDrafts, signOut } from '@/src/account/signOut';
import { getDraftStore } from '@/src/completion/useCompletionDraft';
import { useQueue } from '@/src/queue/QueueProvider';
import { useServices } from '@/src/data';
import { TopBar } from '@/src/shell';
import { AppText, Button, Sheet, StatusChip, Toast } from '@/src/ui';
import { useTheme } from '@/src/theme';

export const ACCOUNT_COPY = {
  signOut: 'Sign out',
  confirmTitle: 'Sign out?',
  confirmBody: 'You will need to sign in again.',
  unsent: (n: number) =>
    n === 1
      ? 'You have 1 unsent job report on this device. Signing out will delete it.'
      : `You have ${n} unsent job reports on this device. Signing out will delete them.`,
  unsentUnknown: "We couldn't check for unsent job reports. Signing out may delete them.",
  supportFailed: "Couldn't open the support page.",
  fallbackName: 'Signed in',
} as const;

/** Account (design §6.7, FR-8.1): who is signed in, support, Sign out. Identity is cached, so it works offline. */
export default function AccountScreen() {
  const theme = useTheme();
  const { user, api, clearLocalSession, setSignedOutNotice } = useSession();
  const services = useServices();
  const queue = useQueue();
  const { storage, config } = services;
  const [confirming, setConfirming] = useState(false);
  // null = still counting; 'unknown' = the count failed (never treated as zero).
  const [unsent, setUnsent] = useState<number | 'unknown' | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!confirming || !user) return;
    let live = true;
    void countUnsentDrafts(storage, user.user_id).then(
      (n) => live && setUnsent(n),
      () => live && setUnsent('unknown'),
    );
    return () => {
      live = false;
    };
  }, [confirming, storage, user]);

  const close = () => {
    setConfirming(false);
    setUnsent(null);
  };

  const confirm = async () => {
    if (!user || unsent === null) return;
    setBusy(true);
    const r = await signOut({
      api,
      storage,
      userId: user.user_id,
      clearLocalSession,
      // Drop pending autosaves of the live draft store so none is written back after the wipe.
      // Stop flushing before the logout POST, then forget the live queue and autosaves.
      pauseSync: () => queue?.pause(),
      photos: services.photos,
      wipeLive: async () => {
        await Promise.allSettled([
          getDraftStore(services).clearAllForUser(user.user_id),
          queue?.queue.clearAll(),
        ]);
      },
    });
    setBusy(false);
    close();
    // The route guard returns to /login; the notice is shown there (it outlives this screen).
    if (!r.cleared) setSignedOutNotice('notCleared');
    else if (!r.revoked) setSignedOutNotice('notRevoked');
  };

  return (
    <View testID="account-screen" style={styles.flex}>
      <TopBar title="Account" />
      <ScrollView contentContainerStyle={styles.content}>
        <View
          style={[
            styles.card,
            { backgroundColor: theme.colors.surface2, borderColor: theme.colors.border },
          ]}
        >
          <AppText variant="title" testID="account-name">
            {user?.name || ACCOUNT_COPY.fallbackName}
          </AppText>
          {user?.company ? <AppText tone="secondary">{user.company}</AppText> : null}
          {user?.contractor_id ? (
            <StatusChip
              label={`Contractor ID ${user.contractor_id}`}
              accessibilityLabel={`Contractor ID ${user.contractor_id}`}
              testID="account-badge"
            />
          ) : null}
        </View>
        <Button
          label="Support"
          testID="account-support"
          accessibilityHint="Opens the support page"
          onPress={() =>
            Linking.openURL(config.supportUrl).catch(() => setToast(ACCOUNT_COPY.supportFailed))
          }
        />
        <Button
          label={ACCOUNT_COPY.signOut}
          testID="account-sign-out"
          onPress={() => setConfirming(true)}
        />
      </ScrollView>
      <Sheet
        visible={confirming}
        title={ACCOUNT_COPY.confirmTitle}
        onDismiss={() => !busy && close()}
        testID="signout-sheet"
      >
        <AppText>{ACCOUNT_COPY.confirmBody}</AppText>
        {unsent === 'unknown' ? (
          <AppText variant="bodyStrong" testID="signout-unsent-unknown">
            {ACCOUNT_COPY.unsentUnknown}
          </AppText>
        ) : typeof unsent === 'number' && unsent > 0 ? (
          <AppText variant="bodyStrong" testID="signout-unsent">
            {ACCOUNT_COPY.unsent(unsent)}
          </AppText>
        ) : null}
        <View style={styles.actions}>
          <Button
            label="Cancel"
            variant="quiet"
            testID="signout-cancel"
            disabled={busy}
            onPress={close}
          />
          <Button
            label={ACCOUNT_COPY.signOut}
            testID="signout-confirm"
            // Disabled until the unsent-draft count settles, so the warning can't be skipped.
            disabled={unsent === null}
            busy={busy}
            onPress={() => void confirm()}
          />
        </View>
      </Sheet>
      <Toast message={toast} onHide={() => setToast(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, gap: 16 },
  card: { borderWidth: 1, borderRadius: 6, padding: 16, gap: 8 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12 },
});
