/** The completion form (design §6.6, FR-7.1): the calibration feed. Every field autosaves. */
import type { CompletionDraft, CompletionErrors, DraftPart, FailureCode } from '@insmartfix/core';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { MIN_TARGET, textStyle, useTheme } from '../theme';
import { AppText, Button } from '../ui';
import { FailureCodePicker } from './FailureCodePicker';

export interface CompletionFormProps {
  draft: CompletionDraft;
  errors: CompletionErrors;
  codes: readonly FailureCode[];
  subtype: string | null | undefined;
  predicted: string | null | undefined;
  onChange: (patch: Partial<CompletionDraft>) => void;
}

function FieldError({ name, errors }: { name: string; errors: CompletionErrors }) {
  const e = errors[name];
  return e ? (
    <AppText accessibilityRole="alert" variant="bodyStrong" testID={`${name}-error`}>
      {e.message}
    </AppText>
  ) : null;
}

export function CompletionForm({
  draft,
  errors,
  codes,
  subtype,
  predicted,
  onChange,
}: CompletionFormProps) {
  const theme = useTheme();
  const c = theme.colors;
  // Labor is edited as text so "1." and "" are possible; the draft holds the parsed number.
  const [laborText, setLaborText] = useState(
    draft.labor_hours === null ? '' : String(draft.labor_hours),
  );
  const input = (multiline = false) => [
    textStyle(theme, 'body'),
    styles.input,
    multiline && styles.multiline,
    { color: c.textPrimary, backgroundColor: c.surface2, borderColor: c.borderInput },
  ];
  const setPart = (i: number, patch: Partial<DraftPart>) =>
    onChange({ parts_used: draft.parts_used.map((p, j) => (j === i ? { ...p, ...patch } : p)) });

  const choice = (label: string, value: boolean) => {
    const on = draft.actual_fault_matched === value;
    return (
      <Pressable
        testID={`matched-${value ? 'yes' : 'no'}`}
        accessibilityRole="radio"
        accessibilityState={{ selected: on, checked: on }}
        onPress={() => onChange({ actual_fault_matched: value })}
        style={[
          styles.choice,
          {
            borderColor: on ? c.textPrimary : c.borderInput,
            borderWidth: on ? 2 : 1,
            backgroundColor: c.surface2,
          },
        ]}
      >
        <AppText variant="bodyStrong">
          {on ? '✓ ' : ''}
          {label}
        </AppText>
      </Pressable>
    );
  };

  return (
    <View style={styles.form} testID="completion-form">
      <FailureCodePicker
        codes={codes}
        subtype={subtype}
        predicted={predicted}
        value={draft.failure_code}
        onChange={(code) => onChange({ failure_code: code })}
        error={errors.failure_code?.message}
      />

      <View style={styles.field}>
        <AppText variant="bodyStrong">Did the fault match the brief? (required)</AppText>
        <View style={styles.row} accessibilityRole="radiogroup">
          {choice('Yes, matched', true)}
          {choice('No, different', false)}
        </View>
        <FieldError name="actual_fault_matched" errors={errors} />
      </View>

      <View style={styles.field}>
        <AppText variant="bodyStrong">Parts used</AppText>
        {draft.parts_used.map((p, i) => (
          <View key={i} style={styles.part} testID={`part-${i}`}>
            <TextInput
              testID={`part-${i}-description`}
              accessibilityLabel={`Part ${i + 1} description`}
              placeholder="Description"
              placeholderTextColor={c.textSecondary}
              value={p.description}
              onChangeText={(t) => setPart(i, { description: t })}
              style={input()}
            />
            <FieldError name={`parts_used.${i}.description`} errors={errors} />
            <View style={styles.row}>
              <TextInput
                testID={`part-${i}-qty`}
                accessibilityLabel={`Part ${i + 1} quantity`}
                placeholder="Qty"
                placeholderTextColor={c.textSecondary}
                keyboardType="number-pad"
                value={String(p.qty)}
                onChangeText={(t) => setPart(i, { qty: Number.parseInt(t, 10) || 0 })}
                style={[...input(), styles.qty]}
              />
              <TextInput
                testID={`part-${i}-code`}
                accessibilityLabel={`Part ${i + 1} code (optional)`}
                placeholder="Part code (optional)"
                placeholderTextColor={c.textSecondary}
                autoCapitalize="characters"
                value={p.part_code ?? ''}
                onChangeText={(t) => setPart(i, { part_code: t })}
                style={[...input(), styles.flex]}
              />
              <Button
                label="Remove"
                variant="quiet"
                accessibilityLabel={`Remove part ${i + 1}`}
                testID={`part-${i}-remove`}
                onPress={() => onChange({ parts_used: draft.parts_used.filter((_, j) => j !== i) })}
              />
            </View>
            <FieldError name={`parts_used.${i}.qty`} errors={errors} />
          </View>
        ))}
        <Button
          label="Add part"
          testID="add-part"
          onPress={() =>
            onChange({ parts_used: [...draft.parts_used, { description: '', qty: 1 }] })
          }
        />
        <FieldError name="parts_used" errors={errors} />
      </View>

      <View style={styles.field}>
        <AppText variant="bodyStrong" nativeID="labor-label">
          Labor hours (required)
        </AppText>
        <TextInput
          testID="labor-hours"
          accessibilityLabel="Labor hours"
          keyboardType="decimal-pad"
          placeholder="e.g. 1.5"
          placeholderTextColor={c.textSecondary}
          value={laborText}
          onChangeText={(t) => {
            setLaborText(t);
            const n = Number.parseFloat(t.replace(',', '.'));
            onChange({ labor_hours: t.trim() === '' || Number.isNaN(n) ? null : n });
          }}
          style={input()}
        />
        <FieldError name="labor_hours" errors={errors} />
      </View>

      <View style={styles.field}>
        <AppText variant="bodyStrong">Root cause / notes</AppText>
        <TextInput
          testID="notes"
          accessibilityLabel="Notes"
          multiline
          value={draft.notes}
          onChangeText={(t) => onChange({ notes: t })}
          style={input(true)}
        />
        <FieldError name="notes" errors={errors} />
      </View>

      <View style={styles.field}>
        <AppText variant="bodyStrong">Who did the work? (required)</AppText>
        <TextInput
          testID="technician"
          accessibilityLabel="Technician"
          value={draft.technician_id}
          onChangeText={(t) => onChange({ technician_id: t })}
          style={input()}
        />
        <FieldError name="technician_id" errors={errors} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 20 },
  field: { gap: 8 },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { minHeight: MIN_TARGET + 4, borderWidth: 1, borderRadius: 6, paddingHorizontal: 12 },
  multiline: { minHeight: 96, paddingTop: 10, textAlignVertical: 'top' },
  qty: { width: 72 },
  part: { gap: 8 },
  choice: {
    flex: 1,
    minHeight: MIN_TARGET,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
