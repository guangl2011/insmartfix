/** Decline sheet (design §6.4, FR-4.2, T-DEC-1): optional reason chips and note; Skip declines in one tap. */
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { MIN_TARGET, textStyle, useTheme } from '../theme';
import { AppText, Button, Sheet } from '../ui';
import type { DeclineReason } from './useInbox';

export const DECLINE_REASONS: readonly { value: DeclineReason; label: string }[] = [
  { value: 'too_far', label: 'Too far' },
  { value: 'no_capacity', label: 'No capacity' },
  { value: 'wrong_skill', label: 'Wrong skill' },
  { value: 'other', label: 'Other' },
];

export interface DeclineSheetProps {
  visible: boolean;
  busy: boolean;
  onDismiss: () => void;
  /** No arguments = Skip (declines with no reason). */
  onDecline: (body: { reason?: DeclineReason; note?: string }) => void;
}

export function DeclineSheet({ visible, busy, onDismiss, onDecline }: DeclineSheetProps) {
  const theme = useTheme();
  const c = theme.colors;
  const [reason, setReason] = useState<DeclineReason | null>(null);
  const [note, setNote] = useState('');
  const dismiss = () => {
    setReason(null);
    setNote('');
    onDismiss();
  };
  return (
    <Sheet visible={visible} title="Decline offer?" onDismiss={dismiss} testID="decline-sheet">
      <AppText tone="secondary">Reason (optional)</AppText>
      <View style={styles.chips}>
        {DECLINE_REASONS.map((r) => {
          const selected = reason === r.value;
          return (
            <Pressable
              key={r.value}
              testID={`decline-reason-${r.value}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setReason(selected ? null : r.value)}
              style={[
                styles.chip,
                {
                  borderColor: selected ? c.textPrimary : c.borderInput,
                  borderWidth: selected ? 2 : 1,
                  backgroundColor: selected ? c.surface1 : c.surface2,
                },
              ]}
            >
              <AppText variant="bodyStrong">
                {selected ? '✓ ' : ''}
                {r.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
      <TextInput
        testID="decline-note"
        accessibilityLabel="Note (optional)"
        placeholder="Note (optional)"
        placeholderTextColor={c.textSecondary}
        value={note}
        onChangeText={setNote}
        maxLength={500}
        style={[
          textStyle(theme, 'body'),
          styles.note,
          { color: c.textPrimary, backgroundColor: c.surface2, borderColor: c.borderInput },
        ]}
      />
      <View style={styles.actions}>
        <Button
          label="Skip"
          variant="quiet"
          testID="decline-skip"
          accessibilityLabel="Skip, decline without a reason"
          disabled={busy}
          onPress={() => onDecline({})}
        />
        <Button
          label="Decline"
          testID="decline-confirm"
          busy={busy}
          onPress={() =>
            onDecline({
              ...(reason ? { reason } : {}),
              ...(note.trim() ? { note: note.trim() } : {}),
            })
          }
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: MIN_TARGET,
    paddingHorizontal: 16,
    borderRadius: 22,
    justifyContent: 'center',
  },
  note: { minHeight: MIN_TARGET + 4, borderWidth: 1, borderRadius: 6, paddingHorizontal: 12 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12 },
});
