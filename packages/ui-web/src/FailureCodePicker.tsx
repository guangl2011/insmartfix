'use client';
import { useId } from 'react';
import type { FailureCodeOption } from '@insmartfix/core';
import { Button } from './Button';
import { cx, focusRing } from './cx';
import { Skeleton } from './Skeleton';

export const FAILURE_CODES_OFFLINE = 'Codes need a connection once. Type the code you found.';

export interface FailureCodePickerProps {
  options: readonly FailureCodeOption[];
  value: string | null;
  query: string;
  onQuery: (q: string) => void;
  onSelect: (code: string) => void;
  /** The catalog is loading (no list yet). */
  loading?: boolean;
  /** The catalog could not be loaded; Retry reloads it. */
  failed?: boolean;
  onRetry?: () => void;
  /** Id of the field-level error text, if any. */
  describedBy?: string;
  invalid?: boolean;
  /** No catalog is available at all and the device is offline (message and typed fallback). */
  offline?: boolean;
  /** Offline with no catalog: the contractor may type the code they found. */
  onUseTyped?: (code: string) => void;
}

/**
 * Failure-code picker (FR-7.1): search box and a radio list, the predicted code first as
 * "Confirm: ...". The chosen row is marked by a check, a heavier border and `aria-checked`, never
 * by color alone and never by the brand teal.
 */
export function FailureCodePicker({
  options,
  value,
  query,
  onQuery,
  onSelect,
  loading,
  failed,
  onRetry,
  describedBy,
  invalid,
  offline,
  onUseTyped,
}: FailureCodePickerProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2" data-testid="failure-code-picker">
      <label htmlFor={`${id}-q`} className="text-body text-secondary">
        Search codes
      </label>
      <input
        id={`${id}-q`}
        data-testid="failure-code-search"
        type="search"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        className={cx(
          'min-h-button w-full rounded-lg border border-border-input bg-surface-2 px-4 text-body text-primary',
          focusRing,
        )}
      />
      {loading ? (
        <div data-testid="failure-code-loading">
          <p role="status" className="sr-only">
            Loading failure codes
          </p>
          <Skeleton lines={3} />
        </div>
      ) : failed ? (
        <div
          data-testid="failure-code-error"
          className="flex flex-col gap-2 rounded-lg border border-border-input p-3"
        >
          <p role="alert" className="m-0 text-body text-primary">
            {offline ? FAILURE_CODES_OFFLINE : "Couldn't load the failure codes."}
          </p>
          {onRetry ? (
            <Button variant="secondary" onClick={onRetry} data-testid="failure-code-retry">
              Retry
            </Button>
          ) : null}
          {onUseTyped && query.trim() ? (
            <Button
              variant="secondary"
              data-testid="failure-code-typed"
              onClick={() => onUseTyped(query.trim())}
            >
              {`Use code "${query.trim()}"`}
            </Button>
          ) : null}
          {value ? (
            <p
              data-testid="failure-code-typed-chosen"
              className="m-0 text-body-strong text-primary"
            >
              ✓ Code: {value}
            </p>
          ) : null}
        </div>
      ) : options.length === 0 ? (
        <p data-testid="failure-code-empty" className="m-0 text-body text-secondary">
          No codes match.
        </p>
      ) : (
        <div
          role="radiogroup"
          aria-label="Failure code"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className="flex flex-col gap-2"
        >
          {options.map((o) => {
            const selected = o.code === value;
            return (
              <button
                key={o.code}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`failure-code-${o.code}`}
                data-selected={selected || undefined}
                onClick={() => onSelect(o.code)}
                className={cx(
                  'flex min-h-button w-full items-center gap-2 rounded-lg bg-surface-2 px-4 py-2 text-left text-body text-primary',
                  selected
                    ? 'border-2 border-current text-body-strong'
                    : 'border border-border-input',
                  focusRing,
                )}
              >
                <span aria-hidden="true" className="w-4 shrink-0">
                  {selected ? '✓' : ''}
                </span>
                <span className="flex-1">
                  {o.display}
                  <span className="block text-secondary">{o.component_group}</span>
                </span>
                {selected ? <span className="sr-only">selected</span> : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
