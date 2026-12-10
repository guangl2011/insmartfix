/**
 * Decision summary (design §6.3.b, FR-3.2, T-WO-1): health score (band + number + label), failure
 * risk (band + label), probable root cause, recommended action, and the confidence line that
 * expands to its evidence. Status color appears only inside HealthScore and RiskBadge (NFR-4).
 * Nothing is shown for a field the engine did not provide: no fabricated diagnosis (principle 4).
 */
import type { components } from '@insmartfix/contracts';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { MIN_TARGET, useTheme } from '../theme';
import { AppText, HealthScore, RiskBadge } from '../ui';
import { ageLabel } from './format';

type Decision = components['schemas']['Decision'];

export interface DecisionSummaryProps {
  decision: Decision;
  /** Server-clock "now" (ms), for the evidence ages. */
  now: number;
}

export function DecisionSummary({ decision, now }: DecisionSummaryProps) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const evidence = decision.evidence ?? [];
  const hasRead = decision.health_score != null || decision.failure_risk != null;

  return (
    <View
      testID="decision-summary"
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface2, borderColor: theme.colors.border },
      ]}
    >
      <AppText variant="headline" accessibilityRole="header">
        Decision summary
      </AppText>

      {hasRead ? (
        <View style={styles.row} testID="decision-risk-line">
          {decision.health_score != null ? (
            <HealthScore score={decision.health_score} size="full" testID="decision-health" />
          ) : null}
          {decision.failure_risk ? (
            <RiskBadge risk={decision.failure_risk} testID="decision-risk" />
          ) : null}
        </View>
      ) : null}

      {decision.root_cause ? (
        <View style={styles.field} testID="decision-cause">
          <AppText variant="bodyStrong">Probable cause</AppText>
          <AppText>{decision.root_cause}</AppText>
        </View>
      ) : null}

      {decision.recommended_action ? (
        <View style={styles.field} testID="decision-action">
          <AppText variant="bodyStrong">Recommended action</AppText>
          <AppText>{decision.recommended_action}</AppText>
        </View>
      ) : null}

      {evidence.length > 0 ? (
        <>
          <Pressable
            testID="decision-evidence-toggle"
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={`${decision.evidence_summary}. ${open ? 'Hide' : 'Show'} the evidence`}
            onPress={() => setOpen((o) => !o)}
            style={styles.toggle}
          >
            <AppText tone="brand" variant="bodyStrong">
              {decision.evidence_summary} {open ? '▾' : '▸'}
            </AppText>
          </Pressable>
          {open ? (
            <View style={styles.evidence} testID="decision-evidence">
              {evidence.map((e, i) => (
                <AppText key={`${e.kind}-${i}`} tone="secondary">
                  {e.summary}
                  {e.at ? `  ·  ${ageLabel(e.at, now)}` : ''}
                </AppText>
              ))}
            </View>
          ) : null}
        </>
      ) : (
        <AppText tone="secondary">{decision.evidence_summary}</AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 6, padding: 16, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 },
  field: { gap: 2 },
  toggle: { minHeight: MIN_TARGET, justifyContent: 'center' },
  evidence: { gap: 6 },
});
