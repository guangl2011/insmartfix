/** Brief Undo affordance right after an advance (design §6.5, T-LIFE-2): 10 s, then it goes away. */
import { useEffect } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { useServices } from '../data';
import { useTheme } from '../theme';
import { AppText, Button } from '../ui';

export const UNDO_MS = 10_000;

export interface UndoBarProps {
  message: string;
  busy: boolean;
  onUndo: () => void;
  onExpire: () => void;
}

export function UndoBar({ message, busy, onUndo, onExpire }: UndoBarProps) {
  const theme = useTheme();
  const { clock } = useServices();
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility?.(`${message}. Undo available for 10 seconds.`);
    const h = clock.setTimeout(onExpire, UNDO_MS);
    return () => clock.clearTimeout(h);
  }, [clock, message, onExpire]);
  return (
    <View
      testID="undo-bar"
      accessibilityLiveRegion="polite"
      style={[
        styles.bar,
        { backgroundColor: theme.colors.surface1, borderColor: theme.colors.borderInput },
      ]}
    >
      <AppText variant="bodyStrong" style={styles.msg}>
        {message}
      </AppText>
      <Button
        label="Undo"
        testID="undo-button"
        accessibilityLabel="Undo, logs a correction"
        busy={busy}
        onPress={onUndo}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 8,
    borderWidth: 1,
    borderRadius: 6,
    padding: 12,
  },
  msg: { flex: 1 },
});
