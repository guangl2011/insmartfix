'use client';
import { useId, type ReactNode } from 'react';
import {
  COMPLETION_LIMITS,
  type CompletionDraft,
  type CompletionErrors,
  type DraftPart,
} from '@insmartfix/core';
import { Button } from './Button';
import { cx, focusRing } from './cx';

/** Ids of the field-level error texts that the radio groups point to with `aria-describedby`. */
export const COMPLETION_ERROR_IDS = {
  failureCode: 'completion-error-failure_code',
  matched: 'completion-error-actual_fault_matched',
} as const;

export interface CompletionFormProps {
  draft: CompletionDraft;
  /** Field errors to show (the screen decides when: touched fields, or all after Submit). */
  errors: CompletionErrors;
  onChange: (patch: Partial<CompletionDraft>) => void;
  /** A field lost focus (the screen marks it touched and validates it). */
  onBlurField?: (field: string) => void;
  /** The failure-code picker (kept apart: it owns its own loading and error states). */
  picker: ReactNode;
  /** The photo picker (FR-7.7), kept apart: it owns its own states. */
  photos?: ReactNode;
  disabled?: boolean;
}

const INPUT =
  'min-h-button w-full rounded-lg border border-border-input bg-surface-2 px-4 text-body text-primary';

function Field({
  name,
  label,
  error,
  hint,
  children,
}: {
  name: string;
  label: string;
  error?: string;
  hint?: string;
  children: (a: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
}) {
  const id = useId();
  const errId = `${id}-err`;
  const hintId = `${id}-hint`;
  const describedBy = [error ? errId : null, hint ? hintId : null].filter(Boolean).join(' ');
  return (
    <div className="flex flex-col gap-1.5" data-field={name}>
      <label htmlFor={id} className="text-body-strong text-primary">
        {label}
      </label>
      {hint ? (
        <p id={hintId} className="m-0 text-body text-secondary">
          {hint}
        </p>
      ) : null}
      {children({ id, describedBy: describedBy || undefined, invalid: !!error })}
      {error ? (
        <p
          id={errId}
          role="alert"
          data-testid={`error-${name}`}
          className="m-0 text-body text-primary"
        >
          <span aria-hidden="true">⚠ </span>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The completion form (FR-7.1, design §6.5): one column, 16 px text, 44 px targets. Errors are text
 * with a glyph and `aria-invalid`, never color. Nothing here validates or submits: the screen owns
 * that, so "Save draft" and "Submit" can behave differently.
 */
export function CompletionForm({
  draft,
  errors,
  onChange,
  onBlurField,
  picker,
  photos,
  disabled,
}: CompletionFormProps) {
  const L = COMPLETION_LIMITS;
  const matchedId = useId();
  const err = (k: string) => errors[k]?.message;
  const setPart = (i: number, patch: Partial<DraftPart>) =>
    onChange({ parts_used: draft.parts_used.map((p, j) => (j === i ? { ...p, ...patch } : p)) });

  return (
    <form
      data-testid="completion-form"
      noValidate
      onSubmit={(e) => e.preventDefault()}
      className="flex flex-col gap-6"
    >
      <fieldset disabled={disabled} className="m-0 flex min-w-0 flex-col gap-6 border-0 p-0">
        <section aria-labelledby={`${matchedId}-code`} className="flex flex-col gap-2">
          <h2 id={`${matchedId}-code`} className="m-0 text-headline text-primary">
            Failure code (required)
          </h2>
          {picker}
          {err('failure_code') ? (
            <p
              id={COMPLETION_ERROR_IDS.failureCode}
              role="alert"
              data-testid="error-failure_code"
              className="m-0 text-body text-primary"
            >
              <span aria-hidden="true">⚠ </span>
              {err('failure_code')}
            </p>
          ) : null}
        </section>

        <div
          role="radiogroup"
          aria-labelledby={`${matchedId}-m`}
          aria-invalid={!!err('actual_fault_matched') || undefined}
          aria-describedby={err('actual_fault_matched') ? COMPLETION_ERROR_IDS.matched : undefined}
          className="flex flex-col gap-2"
        >
          <p id={`${matchedId}-m`} className="m-0 text-body-strong text-primary">
            Did the fault match the brief? (required)
          </p>
          <div className="flex gap-3">
            {([true, false] as const).map((v) => {
              const on = draft.actual_fault_matched === v;
              return (
                <button
                  key={String(v)}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-testid={`matched-${v ? 'yes' : 'no'}`}
                  onClick={() => onChange({ actual_fault_matched: v })}
                  onBlur={() => onBlurField?.('actual_fault_matched')}
                  className={cx(
                    'min-h-button flex-1 rounded-lg bg-surface-2 px-4 text-body-strong text-primary',
                    on ? 'border-2 border-current' : 'border border-border-input',
                    focusRing,
                  )}
                >
                  {on ? '✓ ' : ''}
                  {v ? 'Yes, matched' : 'No, different'}
                </button>
              );
            })}
          </div>
          {err('actual_fault_matched') ? (
            <p
              id={COMPLETION_ERROR_IDS.matched}
              role="alert"
              data-testid="error-actual_fault_matched"
              className="m-0 text-body text-primary"
            >
              <span aria-hidden="true">⚠ </span>
              {err('actual_fault_matched')}
            </p>
          ) : null}
        </div>

        <section className="flex flex-col gap-3" aria-label="Parts used">
          <h2 className="m-0 text-headline text-primary">Parts used</h2>
          {draft.parts_used.map((p, i) => (
            <div
              key={i}
              data-testid={`part-${i}`}
              className="flex flex-col gap-3 rounded-lg border border-border p-3"
            >
              <Field
                name={`parts_used.${i}.description`}
                label={`Part ${i + 1} description (required)`}
                error={err(`parts_used.${i}.description`)}
              >
                {({ id, describedBy, invalid }) => (
                  <input
                    id={id}
                    data-testid={`part-${i}-description`}
                    type="text"
                    maxLength={L.partDescriptionMax}
                    value={p.description}
                    aria-invalid={invalid || undefined}
                    aria-describedby={describedBy}
                    onChange={(e) => setPart(i, { description: e.target.value })}
                    onBlur={() => onBlurField?.(`parts_used.${i}.description`)}
                    className={cx(INPUT, focusRing)}
                  />
                )}
              </Field>
              <Field
                name={`parts_used.${i}.qty`}
                label={`Part ${i + 1} quantity (required)`}
                error={err(`parts_used.${i}.qty`)}
              >
                {({ id, describedBy, invalid }) => (
                  <input
                    id={id}
                    data-testid={`part-${i}-qty`}
                    type="text"
                    inputMode="numeric"
                    value={Number.isFinite(p.qty) ? String(p.qty) : ''}
                    aria-invalid={invalid || undefined}
                    aria-describedby={describedBy}
                    onChange={(e) => {
                      const t = e.target.value.trim();
                      setPart(i, { qty: t === '' ? Number.NaN : Number(t) });
                    }}
                    onBlur={() => onBlurField?.(`parts_used.${i}.qty`)}
                    className={cx(INPUT, focusRing)}
                  />
                )}
              </Field>
              <Button
                variant="quiet"
                data-testid={`part-${i}-remove`}
                aria-label={`Remove part ${i + 1}`}
                onClick={() => onChange({ parts_used: draft.parts_used.filter((_, j) => j !== i) })}
              >
                Remove
              </Button>
            </div>
          ))}
          <Button
            variant="secondary"
            data-testid="add-part"
            disabled={draft.parts_used.length >= L.partsMax}
            onClick={() =>
              onChange({ parts_used: [...draft.parts_used, { description: '', qty: 1 }] })
            }
          >
            Add part
          </Button>
          {err('parts_used') ? (
            <p role="alert" className="m-0 text-body text-primary">
              <span aria-hidden="true">⚠ </span>
              {err('parts_used')}
            </p>
          ) : null}
        </section>

        <LaborField
          draft={draft}
          error={err('labor_hours')}
          onChange={onChange}
          onBlur={onBlurField}
        />

        <Field
          name="notes"
          label="Root cause / notes"
          error={err('notes')}
          hint={`${draft.notes.length} of ${L.notesMax}`}
        >
          {({ id, describedBy, invalid }) => (
            <textarea
              id={id}
              data-testid="notes"
              rows={4}
              value={draft.notes}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              onChange={(e) => onChange({ notes: e.target.value })}
              onBlur={() => onBlurField?.('notes')}
              className={cx(INPUT, 'py-3', focusRing)}
            />
          )}
        </Field>

        {photos}

        <Field
          name="technician_id"
          label="Who did the work? (required)"
          error={err('technician_id')}
        >
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              data-testid="technician"
              type="text"
              maxLength={L.technicianMax}
              value={draft.technician_id}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              onChange={(e) => onChange({ technician_id: e.target.value })}
              onBlur={() => onBlurField?.('technician_id')}
              className={cx(INPUT, focusRing)}
            />
          )}
        </Field>
      </fieldset>
    </form>
  );
}

/** Labor hours is typed text (so "1." and "" are possible mid-edit) that becomes a number. */
function LaborField({
  draft,
  error,
  onChange,
  onBlur,
}: {
  draft: CompletionDraft;
  error?: string;
  onChange: (p: Partial<CompletionDraft>) => void;
  onBlur?: (f: string) => void;
}) {
  return (
    <Field
      name="labor_hours"
      label="Labor hours (required)"
      error={error}
      hint="In quarter hours, up to 24."
    >
      {({ id, describedBy, invalid }) => (
        <input
          id={id}
          data-testid="labor-hours"
          type="text"
          inputMode="decimal"
          defaultValue={draft.labor_hours === null ? '' : String(draft.labor_hours)}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(e) => {
            const t = e.target.value.trim().replace(',', '.');
            onChange({ labor_hours: t === '' ? null : Number(t) });
          }}
          onBlur={() => onBlur?.('labor_hours')}
          className={cx(INPUT, focusRing)}
        />
      )}
    </Field>
  );
}
