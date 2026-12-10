import type { components } from '@insmartfix/contracts';
import { cx } from './cx';

type Stage = components['schemas']['LifecycleStage'];

const STEPS = [
  { key: 'EN_ROUTE', label: 'En route' },
  { key: 'ARRIVED', label: 'Arrived' },
  { key: 'COMPLETE', label: 'Complete' },
] as const;

export interface LifecycleTrackerProps {
  /** The server-derived current stage; null before the first advance. */
  stage: Stage | null;
  /** The job is completed: every step is done. */
  completed?: boolean;
  className?: string;
}

/**
 * The lifecycle steps `En route → Arrived → Complete` (design §6.5, FR-6.1). Progress is carried by
 * a glyph and weight (done ✓, current ●, upcoming ○) and `aria-current="step"`, never by color,
 * and every step stays neutral so the view keeps its single teal accent. The stage always comes
 * from the server, so a second device shows the same step after a refresh (FR-6.4).
 */
export function LifecycleTracker({ stage, completed = false, className }: LifecycleTrackerProps) {
  const index = completed ? STEPS.length : stage === 'ARRIVED' ? 1 : stage === 'EN_ROUTE' ? 0 : -1;
  const steps = STEPS.map((s) => s.label).join(', ');
  const label =
    index < 0
      ? `Not started. Steps: ${steps}`
      : `Step ${Math.min(index + 1, STEPS.length)} of ${STEPS.length}: ${STEPS[Math.min(index, STEPS.length - 1)]!.label}. Steps: ${steps}`;
  return (
    <ol
      aria-label={label}
      data-testid="lifecycle-tracker"
      className={cx('m-0 flex list-none flex-wrap gap-2 p-0', className)}
    >
      {STEPS.map((step, i) => {
        const state = i < index || completed ? 'done' : i === index ? 'current' : 'upcoming';
        return (
          <li
            key={step.key}
            data-step={step.key}
            data-state={state}
            aria-current={state === 'current' ? 'step' : undefined}
            className={cx(
              'inline-flex min-h-tap items-center gap-1.5 rounded-lg border px-3 text-body',
              state === 'current'
                ? 'border-2 border-primary bg-surface-1 text-body-strong text-primary'
                : state === 'done'
                  ? 'border-border-input bg-surface-2 text-primary'
                  : 'border-border bg-surface-2 text-secondary',
            )}
          >
            <span aria-hidden="true">
              {state === 'done' ? '✓' : state === 'current' ? '●' : '○'}
            </span>
            <span>{step.label}</span>
            <span className="sr-only">
              {state === 'done' ? ', done' : state === 'current' ? ', current step' : ', not yet'}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
