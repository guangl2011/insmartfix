/**
 * Offer / active-job card (design §6.2, FR-2.3, T-INBOX-2). The risk line is the ONLY place the
 * reserved status scale appears (RiskBadge + HealthScore, always with text). Offers show the SLA
 * countdown; active jobs show their lifecycle pill. Accept / Decline arrive via `actions` (M5-T5).
 */
import type { components } from '@insmartfix/contracts';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { MIN_TARGET, useTheme } from '../theme';
import { AppText, HealthScore, RiskBadge, StatusChip, dispatchLabel } from '../ui';
import { SlaCountdown } from './SlaCountdown';

export type OfferSummary = components['schemas']['OfferSummary'];

export interface OfferCardProps {
  offer: OfferSummary;
  variant: 'offer' | 'active';
  onOpen: (woId: string) => void;
  /** Read-only and dimmed while offline (design §6.2). */
  dimmed?: boolean;
  /** The server reports this offer expired. */
  expired?: boolean;
  /** Accept / Decline row, supplied by the inbox actions (M5-T5). */
  actions?: ReactNode;
  testID?: string;
}

/** "82% match" from the caller's own 0–1 match score. */
export const matchLabel = (score: number) => `${Math.round(score * 100)}% match`;

export function OfferCard({
  offer,
  variant,
  onOpen,
  dimmed = false,
  expired = false,
  actions,
  testID,
}: OfferCardProps) {
  const theme = useTheme();
  const c = theme.colors;
  const where = `${offer.site.name}, ${offer.site.location}`;
  const likely = offer.teaser.likely_cause;
  const teaser = likely
    ? `Likely: ${likely}  ·  ${matchLabel(offer.match_score)}`
    : matchLabel(offer.match_score);
  const hasRisk = offer.failure_risk != null || offer.health_score != null;

  return (
    <View
      testID={testID ?? `offer-${offer.wo_id}`}
      style={[
        styles.card,
        { backgroundColor: c.surface2, borderColor: c.border, opacity: dimmed ? 0.7 : 1 },
      ]}
    >
      <View style={styles.top}>
        <Pressable
          testID={`offer-${offer.wo_id}-open`}
          accessibilityRole="button"
          accessibilityLabel={`${offer.asset.name}, ${where}. ${offer.symptom}. ${teaser}`}
          accessibilityHint="Opens the work order"
          onPress={() => onOpen(offer.wo_id)}
          style={styles.body}
        >
          <AppText variant="bodyStrong">
            {offer.asset.name}
            {'  ·  '}
            {where}
          </AppText>
          <AppText>{offer.symptom}</AppText>
          <AppText tone="secondary">{teaser}</AppText>
        </Pressable>
        {variant === 'offer' ? (
          <SlaCountdown
            deadline={offer.sla_deadline}
            serverExpired={expired}
            testID={`offer-${offer.wo_id}-sla`}
          />
        ) : null}
      </View>

      {variant === 'active' ? (
        <StatusChip
          label={dispatchLabel(offer.dispatch_state, offer.lifecycle_stage)}
          testID={`offer-${offer.wo_id}-stage`}
        />
      ) : null}

      {hasRisk ? (
        <View style={styles.risk} testID={`offer-${offer.wo_id}-risk`}>
          {offer.failure_risk ? <RiskBadge risk={offer.failure_risk} /> : null}
          {offer.health_score != null ? <HealthScore score={offer.health_score} /> : null}
        </View>
      ) : null}

      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 6, padding: 16, gap: 10 },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  body: { flex: 1, gap: 4, minHeight: MIN_TARGET },
  risk: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12 },
});
