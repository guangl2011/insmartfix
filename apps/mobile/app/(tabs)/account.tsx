import { useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { useSession } from '@/src/auth';
import { countUnsentDrafts, signOut } from '@/src/account/signOut';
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
  notRevoked: "Signed out here. We couldn't reach the server to end the session everywhere.",
  notCleared: "Signed out, but we couldn't fully clear this device. We'll retry next launch.",
} as const;

/** Account (design §6.7, FR-8.1): who is signed in, support, Sign out. Identity is cached, so it works offline. */
export default function AccountScreen() {
  const theme = useTheme();
  const { user, api, clearLocalSession } = useSession();
  const { storage, config } = useServices();
  const [confirming, setConfirming] = useState(false);
  const [unsent, setUnsent] = useState(0);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!confirming || !user) return;
    let live = true;
    void countUnsentDrafts(storage, user.user_id)
      .catch(() => 0)
      .then((n) => live && setUnsent(n));
    return () => {
      live = false;
    };
  }, [confirming, storage, user]);

  const confirm = async () => {
    if (!user) return;
    setBusy(true);
    const r = await signOut({ api, storage, userId: user.user_id, clearLocalSession });
    setBusy(false);
    setConfirming(false);
    // The route guard returns to /login once signed out; surface anything partial before that.
    if (!r.cleared) setToast(ACCOUNT_COPY.notCleared);
    else if (!r.revoked) setToast(ACCOUNT_COPY.notRevoked);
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
            {user?.name ?? ''}
          </AppText>
          {user?.company ? <AppText tone="secondary">{user.company}</AppText> : null}
          {user?.contractor_id ? (
            <StatusChip
              label={`Contractor ${user.contractor_id.slice(0, 8)}`}
              testID="account-badge"
            />
          ) : null}
        </View>
        <Button
          label="Support"
          testID="account-support"
          accessibilityHint="Opens the support page"
          onPress={() => void Linking.openURL(config.supportUrl)}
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
        onDismiss={() => !busy && setConfirming(false)}
        testID="signout-sheet"
      >
        <AppText>{ACCOUNT_COPY.confirmBody}</AppText>
        {unsent > 0 ? (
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
            onPress={() => setConfirming(false)}
          />
          <Button
            label={ACCOUNT_COPY.signOut}
            testID="signout-confirm"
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
