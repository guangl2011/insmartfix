/**
 * Searchable failure-code picker (FR-7.1, FR-7.4, T-COMP-2). The engine's predicted code is
 * offered first as "Confirm: …" but is just another choice: the contractor's pick is what is saved.
 */
import { orderFailureCodes, type FailureCode } from '@insmartfix/core';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { MIN_TARGET, textStyle, useTheme } from '../theme';
import { AppText, Button } from '../ui';

export interface FailureCodePickerProps {
  codes: readonly FailureCode[];
  subtype: string | null | undefined;
  predicted: string | null | undefined;
  value: string | null;
  onChange: (code: string) => void;
  error?: string;
  /** Offline with nothing cached: the picker cannot list codes. */
  offline?: boolean;
}

const MAX_SHOWN = 8;

export function FailureCodePicker({
  codes,
  subtype,
  predicted,
  value,
  onChange,
  error,
  offline = false,
}: FailureCodePickerProps) {
  const theme = useTheme();
  const c = theme.colors;
  const [query, setQuery] = useState('');
  const options = useMemo(
    () => orderFailureCodes(codes, predicted, subtype, query),
    [codes, predicted, subtype, query],
  );
  const selected = codes.find((x) => x.code === value);
  return (
    <View style={styles.box} testID="failure-code-picker">
      <AppText variant="bodyStrong" accessibilityRole="header">
        Failure code (required)
      </AppText>
      {value ? (
        <AppText testID="failure-code-selected" variant="bodyStrong">
          Selected: ✓ {selected ? selected.label : value}
        </AppText>
      ) : null}
      <TextInput
        testID="failure-code-search"
        accessibilityLabel="Search failure codes, or type the code you found"
        placeholder="Search by code, part or group"
        placeholderTextColor={c.textSecondary}
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
        autoCorrect={false}
        style={[
          textStyle(theme, 'body'),
          styles.input,
          { color: c.textPrimary, backgroundColor: c.surface2, borderColor: c.borderInput },
        ]}
      />
      <View accessibilityRole="radiogroup" style={styles.box}>
        {options.length === 0 ? (
          <AppText tone="secondary" testID="failure-code-empty">
            {codes.length === 0
              ? offline
                ? 'Codes need a connection once. Type the code you found.'
                : 'Codes are not loaded yet.'
              : 'No codes match.'}
          </AppText>
        ) : (
          options.slice(0, MAX_SHOWN).map((o) => (
            <Pressable
              key={o.code}
              testID={`failure-code-${o.code}`}
              accessibilityRole="radio"
              accessibilityState={{ selected: o.code === value, checked: o.code === value }}
              onPress={() => onChange(o.code)}
              style={[
                styles.option,
                {
                  borderColor: o.code === value ? c.textPrimary : c.borderInput,
                  borderWidth: o.code === value ? 2 : 1,
                  backgroundColor: c.surface2,
                },
              ]}
            >
              <AppText variant={o.predicted ? 'bodyStrong' : 'body'}>
                {o.code === value ? '✓ ' : ''}
                {o.display}
              </AppText>
              <AppText tone="secondary">{o.component_group}</AppText>
            </Pressable>
          ))
        )}
      </View>
      {codes.length === 0 && query.trim() ? (
        <Button
          label={`Use code "${query.trim()}"`}
          testID="failure-code-typed"
          onPress={() => onChange(query.trim())}
        />
      ) : null}
      {options.length > MAX_SHOWN ? (
        <AppText tone="secondary">
          Showing {MAX_SHOWN} of {options.length}. Search to narrow.
        </AppText>
      ) : null}
      {error ? (
        <AppText accessibilityRole="alert" variant="bodyStrong" testID="failure_code-error">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 8 },
  input: { minHeight: MIN_TARGET + 4, borderWidth: 1, borderRadius: 6, paddingHorizontal: 12 },
  option: { minHeight: MIN_TARGET, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 8 },
});
