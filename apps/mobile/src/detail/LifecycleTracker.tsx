/** En route → Arrived → Complete (design §6.5). The current stage is a brand chip; never a status color. */
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme';
import { AppText, StatusChip } from '../ui';
import type { LifecycleStage } from './lifecycle';

const STEPS = [
  { key: 'EN_ROUTE', label: 'En route' },
  { key: 'ARRIVED', label: 'Arrived' },
  { key: 'COMPLETE', label: 'Complete' },
] as const;

export interface LifecycleTrackerProps {
  stage: LifecycleStage | null | undefined;
  completed?: boolean;
}

export function currentStep(stage: LifecycleStage | null | undefined, completed: boolean) {
  return completed ? 'COMPLETE' : (stage ?? null);
}

export function LifecycleTracker({ stage, completed = false }: LifecycleTrackerProps) {
  const theme = useTheme();
  const current = currentStep(stage, completed);
  const reached = current ? STEPS.findIndex((s) => s.key === current) : -1;
  return (
    <View
      testID="lifecycle-tracker"
      accessible
      accessibilityLabel={`Progress: ${
        current ? STEPS.find((s) => s.key === current)!.label : 'Accepted, not yet en route'
      }`}
      style={styles.row}
    >
      {STEPS.map((s, i) => (
        <View key={s.key} style={styles.step}>
          {i === reached ? (
            <StatusChip label={s.label} tone="brand" testID={`lifecycle-${s.key}`} />
          ) : (
            <AppText tone={i < reached ? 'primary' : 'secondary'} testID={`lifecycle-${s.key}`}>
              {i < reached ? `✓ ${s.label}` : s.label}
            </AppText>
          )}
          {i < STEPS.length - 1 ? (
            <AppText tone="secondary" style={{ color: theme.colors.textSecondary }}>
              →
            </AppText>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
