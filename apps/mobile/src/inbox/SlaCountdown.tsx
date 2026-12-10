/**
 * SLA countdown (design §7.5, FR-2.4, T-SLA-1/2, T-A11Y-2). Time is read from the SERVER clock
 * (offset from each response's `server_time`), so a wrong device clock cannot skew it. Urgency is
 * carried by label and weight, never color (red is risk, not time). Expiry here is advisory until
 * the server says EXPIRED.
 */
import { formatSla, slaRemainingMs, type SlaDisplay } from '@insmartfix/core';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, View } from 'react-native';
import { useServices } from '../data';
import { useTheme } from '../theme';
import { AppText } from '../ui';

export interface SlaCountdownProps {
  /** The offer's `sla_deadline` (ISO-8601). Nothing renders without one. */
  deadline: string | null | undefined;
  /** The server reports the offer expired (overrides the local countdown). */
  serverExpired?: boolean;
  testID?: string;
}

const TICK_MS = 1_000;

/** The current display on the server clock; re-evaluated every second while mounted. */
export function useSlaDisplay(
  deadline: string | null | undefined,
  serverExpired = false,
): SlaDisplay | null {
  const { clock } = useServices();
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!deadline || serverExpired) return;
    const id = setInterval(() => setTick((n) => n + 1), TICK_MS);
    return () => clearInterval(id);
  }, [deadline, serverExpired]);
  const remaining = slaRemainingMs(deadline, clock);
  if (remaining === null && !serverExpired) return null;
  return formatSla(remaining ?? 0, { serverExpired });
}

function usePulse(active: boolean) {
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!active) {
      opacity.setValue(1);
      return;
    }
    let loop: Animated.CompositeAnimation | null = null;
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!live || reduce) return;
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(opacity, { toValue: 0.45, duration: 700, useNativeDriver: true }),
          Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
        ]),
      );
      loop.start();
    });
    return () => {
      live = false;
      loop?.stop();
      opacity.setValue(1);
    };
  }, [active, opacity]);
  return opacity;
}

export function SlaCountdown({ deadline, serverExpired = false, testID }: SlaCountdownProps) {
  const theme = useTheme();
  const display = useSlaDisplay(deadline, serverExpired);
  const opacity = usePulse(display?.pulse ?? false);
  if (!display) return null;
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={display.accessibleLabel}
      // Minute-level changes are announced politely; the per-second final minute is not, so a
      // screen reader is not interrupted every second (read on focus instead).
      accessibilityLiveRegion={display.state === 'urgent' ? 'none' : 'polite'}
      style={styles.row}
    >
      {display.glyph ? (
        <Animated.Text
          importantForAccessibility="no"
          // Decorative; the label carries the meaning.
          style={[
            styles.glyph,
            {
              opacity,
              color: display.muted ? theme.colors.textSecondary : theme.colors.textPrimary,
            },
          ]}
        >
          {display.glyph}
        </Animated.Text>
      ) : null}
      <AppText
        variant={display.weight === 'regular' ? 'body' : 'bodyStrong'}
        // "Muted" is expressed by tone `secondary` (AA); textMuted is decoration-only (<4.5:1).
        tone={display.muted ? 'secondary' : 'primary'}
        style={display.weight === 'bold' ? styles.bold : undefined}
      >
        {display.label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 24 },
  glyph: { fontSize: 16, lineHeight: 24 },
  bold: { fontWeight: '800' },
});
