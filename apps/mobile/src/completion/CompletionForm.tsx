/** The completion form (design §6.6, FR-7.1): the calibration feed. Every field autosaves. */
import {
  COMPLETION_LIMITS,
  type CompletionDraft,
  CompletionErrors,
  DraftPart,
  FailureCode,
} from '@insmartfix/core';
import {
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentRef,
  type Ref,
} from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { MIN_TARGET, textStyle, useTheme } from '../theme';
import { AppText, Button } from '../ui';
import { FailureCodePicker } from './FailureCodePicker';

/** Field order on screen: the first error in this order gets scroll + focus. */
const ORDER = [
  'failure_code',
  'actual_fault_matched',
  'parts_used',
  'labor_hours',
  'notes',
  'technician_id',
];
const groupOf = (key: string) => (key.startsWith('parts_used') ? 'parts_used' : key);

export interface CompletionFormHandle {
  /** Scrolls to and focuses the first invalid field (or just scrolls for non-text fields). */
  focusFirstError(errors: CompletionErrors): void;
}

export interface CompletionFormProps {
  draft: CompletionDraft;
  errors: CompletionErrors;
  codes: readonly FailureCode[];
  subtype: string | null | undefined;
  predicted: string | null | undefined;
  offline?: boolean;
  onChange: (patch: Partial<CompletionDraft>) => void;
  photos: {
    busy: boolean;
    denied: 'camera' | 'library' | null;
    onOpenSettings: () => void;
    assetName: string;
    onAdd: (source: 'camera' | 'library') => void;
    onRemove: (localId: string) => void;
  };
  /** Called with the Y offset of a field so the screen can scroll it into view. */
  scrollToY: (y: number) => void;
  ref?: Ref<CompletionFormHandle>;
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
  offline,
  onChange,
  photos,
  scrollToY,
  ref,
}: CompletionFormProps) {
  const theme = useTheme();
  const c = theme.colors;
  // Labor is edited as text so "1." and "" are possible; the draft holds the parsed number.
  const [laborText, setLaborText] = useState(
    draft.labor_hours === null ? '' : String(draft.labor_hours),
  );
  // Layout offsets and input handles for scroll + focus on the first error (not render data).
  const ys = useRef<Record<string, number>>({});
  const inputs = useRef<Record<string, ComponentRef<typeof TextInput> | null>>({});
  const at = useCallback(
    (name: string) => (e: LayoutChangeEvent) => {
      ys.current[name] = e.nativeEvent.layout.y;
    },
    [],
  );
  const reg = useCallback(
    (key: string) => (r: ComponentRef<typeof TextInput> | null) => {
      inputs.current[key] = r;
    },
    [],
  );

  useImperativeHandle(ref, () => ({
    focusFirstError(errs) {
      const groups = new Set(Object.keys(errs).map(groupOf));
      const first = ORDER.find((g) => groups.has(g));
      if (!first) return;
      scrollToY(Math.max(0, (ys.current[first] ?? 0) - 12));
      const key = Object.keys(errs).find((k) => groupOf(k) === first)!;
      inputs.current[key === first ? first : key]?.focus();
    },
  }));

  // An invalid field gets a thicker neutral border as well as its message (never color alone).
  const input = (name: string, multiline = false) => [
    textStyle(theme, 'body'),
    styles.input,
    multiline && styles.multiline,
    {
      color: c.textPrimary,
      backgroundColor: c.surface2,
      borderColor: errors[name] ? c.textPrimary : c.borderInput,
      borderWidth: errors[name] ? 3 : 1,
    },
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
            borderColor: on || errors.actual_fault_matched ? c.textPrimary : c.borderInput,
            borderWidth: on || errors.actual_fault_matched ? 2 : 1,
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
      <View onLayout={at('failure_code')}>
        <FailureCodePicker
          codes={codes}
          subtype={subtype}
          predicted={predicted}
          value={draft.failure_code}
          onChange={(code) => onChange({ failure_code: code })}
          error={errors.failure_code?.message}
          offline={offline}
        />
      </View>

      <View style={styles.field} onLayout={at('actual_fault_matched')}>
        <AppText variant="bodyStrong">Did the fault match the brief? (required)</AppText>
        <View style={styles.row} accessibilityRole="radiogroup">
          {choice('Yes, matched', true)}
          {choice('No, different', false)}
        </View>
        <FieldError name="actual_fault_matched" errors={errors} />
      </View>

      <View style={styles.field} onLayout={at('parts_used')}>
        <AppText variant="bodyStrong">Parts used</AppText>
        {draft.parts_used.map((p, i) => (
          <View key={i} style={styles.part} testID={`part-${i}`}>
            <TextInput
              testID={`part-${i}-description`}
              ref={reg(`parts_used.${i}.description`)}
              accessibilityLabel={`Part ${i + 1} description, required`}
              placeholder="Description"
              placeholderTextColor={c.textSecondary}
              value={p.description}
              onChangeText={(t) => setPart(i, { description: t })}
              style={input(`parts_used.${i}.description`)}
            />
            <FieldError name={`parts_used.${i}.description`} errors={errors} />
            <View style={styles.row}>
              <TextInput
                testID={`part-${i}-qty`}
                ref={reg(`parts_used.${i}.qty`)}
                accessibilityLabel={`Part ${i + 1} quantity, required, whole number`}
                placeholder="Qty"
                placeholderTextColor={c.textSecondary}
                keyboardType="number-pad"
                value={p.qty > 0 ? String(p.qty) : ''}
                onChangeText={(t) => setPart(i, { qty: Number.parseInt(t, 10) || 0 })}
                style={[...input(`parts_used.${i}.qty`), styles.qty]}
              />
              <TextInput
                testID={`part-${i}-code`}
                accessibilityLabel={`Part ${i + 1} code, optional`}
                placeholder="Part code (optional)"
                placeholderTextColor={c.textSecondary}
                autoCapitalize="characters"
                value={p.part_code ?? ''}
                onChangeText={(t) => setPart(i, { part_code: t })}
                style={[...input(`parts_used.${i}.part_code`), styles.flex]}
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

      <View style={styles.field} onLayout={at('labor_hours')}>
        <AppText variant="bodyStrong">Labor hours (required)</AppText>
        <AppText tone="secondary" testID="labor-hint">
          In quarter hours (0.25)
        </AppText>
        <TextInput
          testID="labor-hours"
          ref={reg('labor_hours')}
          accessibilityLabel="Labor hours, required, in quarter hours"
          keyboardType="decimal-pad"
          placeholder="e.g. 1.5"
          placeholderTextColor={c.textSecondary}
          value={laborText}
          onChangeText={(t) => {
            setLaborText(t);
            const n = Number.parseFloat(t.replace(',', '.'));
            onChange({ labor_hours: t.trim() === '' || Number.isNaN(n) ? null : n });
          }}
          style={input('labor_hours')}
        />
        <FieldError name="labor_hours" errors={errors} />
      </View>

      <View style={styles.field} onLayout={at('photos')}>
        <AppText variant="bodyStrong">
          Photos ({draft.photos.length} of {COMPLETION_LIMITS.photosMax}, optional)
        </AppText>
        {draft.photos.map((p, i) => (
          <View key={p.local_id} style={styles.row} testID={`photo-${i}`}>
            <Image
              source={{ uri: p.local_id }}
              accessibilityLabel={`Photo ${i + 1} of ${draft.photos.length}, taken for ${photos.assetName}`}
              accessibilityIgnoresInvertColors
              style={styles.thumb}
            />
            <AppText style={styles.flex} tone="secondary">
              {p.photo_id ? 'Uploaded' : 'Will upload with your report'}
            </AppText>
            <Button
              label="Remove"
              variant="quiet"
              accessibilityLabel={`Remove photo ${i + 1}`}
              testID={`photo-${i}-remove`}
              onPress={() => photos.onRemove(p.local_id)}
            />
          </View>
        ))}
        {photos.busy ? (
          <AppText tone="secondary" accessibilityLiveRegion="polite" testID="photo-preparing">
            Preparing photo…
          </AppText>
        ) : null}
        {photos.denied ? (
          <View style={styles.field} testID="photo-denied">
            <AppText accessibilityRole="alert" variant="bodyStrong">
              {photos.denied === 'camera'
                ? 'Camera access is off. Turn it on in Settings.'
                : 'Photo library access is off. Turn it on in Settings.'}
            </AppText>
            <Button
              label="Open Settings"
              testID="photo-open-settings"
              onPress={photos.onOpenSettings}
            />
          </View>
        ) : null}
        {draft.photos.length >= COMPLETION_LIMITS.photosMax ? (
          <AppText tone="secondary" testID="photo-limit">
            {COMPLETION_LIMITS.photosMax} of {COMPLETION_LIMITS.photosMax} photos. Remove one to add
            another.
          </AppText>
        ) : (
          <View style={[styles.row, styles.wrap]}>
            <Button
              label="Take photo"
              testID="photo-camera"
              disabled={photos.busy}
              onPress={() => photos.onAdd('camera')}
            />
            <Button
              label="Choose photo"
              testID="photo-library"
              disabled={photos.busy}
              onPress={() => photos.onAdd('library')}
            />
          </View>
        )}
        <FieldError name="photos" errors={errors} />
      </View>

      <View style={styles.field} onLayout={at('notes')}>
        <AppText variant="bodyStrong">Root cause / notes</AppText>
        <TextInput
          testID="notes"
          ref={reg('notes')}
          accessibilityLabel="Root cause and notes, optional"
          multiline
          value={draft.notes}
          onChangeText={(t) => onChange({ notes: t })}
          style={input('notes', true)}
        />
        <FieldError name="notes" errors={errors} />
      </View>

      <View style={styles.field} onLayout={at('technician_id')}>
        <AppText variant="bodyStrong">Who did the work? (required)</AppText>
        <TextInput
          testID="technician"
          ref={reg('technician_id')}
          accessibilityLabel="Technician, required"
          value={draft.technician_id}
          onChangeText={(t) => onChange({ technician_id: t })}
          style={input('technician_id')}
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
  wrap: { flexWrap: 'wrap' },
  input: { minHeight: MIN_TARGET + 4, borderRadius: 6, paddingHorizontal: 12 },
  multiline: { minHeight: 96, paddingTop: 10, textAlignVertical: 'top' },
  qty: { width: 72 },
  part: { gap: 8 },
  thumb: { width: 56, height: 56, borderRadius: 6 },
  choice: {
    flex: 1,
    minHeight: MIN_TARGET,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
