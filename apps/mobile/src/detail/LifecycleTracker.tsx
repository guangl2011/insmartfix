/** En route → Arrived → Complete (design §6.5). No chip and no color: a glyph and weight mark the current step (one teal per view, NFR-4). */
import { StyleSheet, View } from 'react-native';
import { AppText } from '../ui';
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
  const current = currentStep(stage, completed);
  const reached = current ? STEPS.findIndex((s) => s.key === current) : -1;
  const names = STEPS.map((s) => s.label).join(', ');
  const label =
    reached < 0
      ? `Accepted, not yet en route. Steps: ${names}`
      : `Step ${reached + 1} of ${STEPS.length}: ${STEPS[reached]!.label}. Steps: ${names}`;
  return (
    <View testID="lifecycle-tracker" accessible accessibilityLabel={label} style={styles.row}>
      {STEPS.map((s, i) => {
        // Not color: a glyph and weight mark the state (done / current / upcoming).
        const done = i < reached || (completed && i === reached);
        const here = i === reached && !completed;
        return (
          <View key={s.key} style={styles.step}>
            <AppText
              variant={here ? 'bodyStrong' : 'body'}
              tone={here || done ? 'primary' : 'secondary'}
              testID={`lifecycle-${s.key}`}
            >
              {done ? '✓ ' : here ? '● ' : ''}
              {s.label}
            </AppText>
            {i < STEPS.length - 1 ? <AppText tone="secondary">→</AppText> : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
