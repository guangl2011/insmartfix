import { StyleSheet, View } from 'react-native';
import { Button } from '../ui';

export interface OfferActionsProps {
  woId: string;
  /** Exactly one Accept per view is the brand primary (design §3.6): the top offer's. */
  primary: boolean;
  accepting: boolean;
  /** Read-only (offline, or another action in flight). */
  disabled: boolean;
  onAccept: (woId: string) => void;
  onDecline: (woId: string) => void;
}

/** Decline (secondary) and Accept (design §6.2 / §6.4). */
export function OfferActions({
  woId,
  primary,
  accepting,
  disabled,
  onAccept,
  onDecline,
}: OfferActionsProps) {
  return (
    <View style={styles.row}>
      <Button
        label="Decline"
        variant="quiet"
        testID={`offer-${woId}-decline`}
        disabled={disabled || accepting}
        onPress={() => onDecline(woId)}
      />
      <Button
        label={accepting ? 'Accepting…' : 'Accept'}
        accessibilityLabel={accepting ? 'Accepting' : 'Accept offer'}
        variant={primary ? 'primary' : 'secondary'}
        testID={`offer-${woId}-accept`}
        busy={accepting}
        disabled={disabled}
        onPress={() => onAccept(woId)}
      />
    </View>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', gap: 12 } });
