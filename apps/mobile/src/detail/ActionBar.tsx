/**
 * Sticky action bar (design §6.3, FR-3.7, T-WO-5): pinned below the scrolling content, safe-area
 * aware, holding exactly one brand-teal primary for the current state, plus Decline (neutral) while
 * the work order is still an offer. The lifecycle primaries are enabled by M5-T7 / M5-T8 through
 * `onPrimary`; until a handler is supplied they render disabled rather than doing nothing.
 */
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme';
import { Button } from '../ui';
import type { PrimaryAction } from './primaryAction';

export interface ActionBarProps {
  action: PrimaryAction;
  busy?: boolean;
  /** Offline or another action in flight: the bar stays visible but read-only. */
  disabled?: boolean;
  onPrimary?: () => void;
  /** Shown only for an offer. */
  onDecline?: () => void;
}

export function ActionBar({
  action,
  busy = false,
  disabled = false,
  onPrimary,
  onDecline,
}: ActionBarProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      testID="action-bar"
      style={[
        styles.bar,
        {
          backgroundColor: theme.colors.surface2,
          borderTopColor: theme.colors.border,
          paddingBottom: 12 + insets.bottom,
        },
      ]}
    >
      {onDecline ? (
        <Button
          testID="detail-decline"
          label="Decline"
          accessibilityLabel="Decline this job"
          disabled={disabled || busy}
          onPress={onDecline}
        />
      ) : null}
      <Button
        variant="primary"
        label={busy && action.kind === 'accept' ? 'Accepting…' : action.label}
        accessibilityLabel={busy && action.kind === 'accept' ? 'Accepting' : action.label}
        busy={busy}
        disabled={disabled || !onPrimary}
        onPress={onPrimary ?? (() => {})}
        style={styles.primary}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  primary: { flex: 1 },
});
