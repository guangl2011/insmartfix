/**
 * Pre-diagnostic packet (design §6.3.c, FR-3.3, FR-3.4, T-WO-2, T-WO-3): asset identity, recent
 * events, recent maintenance, active insights, predicted parts. A section with nothing in it is
 * not drawn (no empty boxes). With no packet the honest no-history panel stands in; it never
 * implies breakage and never shows a cause.
 */
import type { components } from '@insmartfix/contracts';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme';
import { AppText } from '../ui';
import { ageLabel, percent } from './format';

type Packet = components['schemas']['Packet'];

/** Exact copy from design §6.3 / FR-3.4. */
export const NO_HISTORY_COPY =
  "No history on this asset yet. Proceed with the reported symptom and your own inspection — this job will start building the asset's record.";

function Section({
  title,
  testID,
  children,
}: {
  title: string;
  testID: string;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View
      testID={testID}
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface2, borderColor: theme.colors.border },
      ]}
    >
      <AppText variant="headline" accessibilityRole="header">
        {title}
      </AppText>
      {children}
    </View>
  );
}

export function NoHistoryPanel() {
  const theme = useTheme();
  return (
    <View
      testID="packet-no-history"
      accessible
      accessibilityLabel={NO_HISTORY_COPY}
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface1, borderColor: theme.colors.borderStrong },
      ]}
    >
      <AppText>{NO_HISTORY_COPY}</AppText>
    </View>
  );
}

export function PacketSections({ packet, now }: { packet: Packet; now: number }) {
  const id = packet.asset_identity;
  const identity = [
    id.make || id.model ? [id.make, id.model].filter(Boolean).join(' ') : null,
    id.install_year ? `Installed ${id.install_year}` : null,
    id.location ?? null,
    id.duty ?? null,
  ].filter((v): v is string => !!v);

  return (
    <>
      <Section title="Asset" testID="packet-identity">
        <AppText variant="bodyStrong">
          {id.name} · {id.subtype}
        </AppText>
        {identity.map((line) => (
          <AppText key={line} tone="secondary">
            {line}
          </AppText>
        ))}
      </Section>

      {packet.recent_events.length > 0 ? (
        <Section title="Recent events" testID="packet-events">
          {packet.recent_events.map((e, i) => (
            <View key={`${e.at}-${i}`} style={styles.item}>
              <AppText>{e.summary}</AppText>
              <AppText tone="secondary">
                {e.kind} · {ageLabel(e.at, now)}
              </AppText>
            </View>
          ))}
        </Section>
      ) : null}

      {packet.recent_maintenance.length > 0 ? (
        <Section title="Recent maintenance" testID="packet-maintenance">
          {packet.recent_maintenance.map((m, i) => (
            <View key={`${m.at}-${i}`} style={styles.item}>
              <AppText>{m.summary}</AppText>
              <AppText tone="secondary">
                {m.performed_by ? `${m.performed_by} · ` : ''}
                {ageLabel(m.at, now)}
              </AppText>
            </View>
          ))}
        </Section>
      ) : null}

      {packet.active_insights.length > 0 ? (
        <Section title="Active insights" testID="packet-insights">
          {packet.active_insights.map((s, i) => (
            <View key={i} style={styles.item}>
              <AppText>{s.summary}</AppText>
              {s.confidence != null ? (
                <AppText tone="secondary">{percent(s.confidence)} confidence</AppText>
              ) : null}
            </View>
          ))}
        </Section>
      ) : null}

      {packet.predicted_parts.length > 0 ? (
        <Section title="Predicted parts" testID="packet-parts">
          {packet.predicted_parts.map((p, i) => (
            <View key={`${p.part_code ?? p.description}-${i}`} style={styles.item}>
              <AppText>
                {p.qty}× {p.description}
              </AppText>
              <AppText tone="secondary">
                {[p.part_code, p.likelihood != null ? `${percent(p.likelihood)} likely` : null]
                  .filter(Boolean)
                  .join(' · ')}
              </AppText>
            </View>
          ))}
        </Section>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 6, padding: 16, gap: 10 },
  item: { gap: 2 },
});
