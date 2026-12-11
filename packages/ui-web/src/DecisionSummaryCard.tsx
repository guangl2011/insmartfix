'use client';
import { useId, useState } from 'react';
import type { components } from '@insmartfix/contracts';
import { cx, focusRing } from './cx';
import { ageLabel } from './format';
import { HealthScore } from './HealthScore';
import { RiskBadge } from './RiskBadge';

type Decision = components['schemas']['Decision'];

export interface DecisionSummaryCardProps {
  decision: Decision;
  /** Server-clock "now" (ms), for the evidence ages. */
  now: number;
  className?: string;
}

/**
 * Decision summary (design §6.3.b, FR-3.2, T-WO-1): health score (band + number + label), failure
 * risk (band + label), probable root cause, recommended action, and the confidence line that
 * expands to its evidence. Status color appears only inside HealthScore and RiskBadge (NFR-4).
 * A field the engine did not provide is not drawn: no fabricated diagnosis (principle 4). All
 * engine text is rendered as text, never as HTML.
 */
export function DecisionSummaryCard({ decision, now, className }: DecisionSummaryCardProps) {
  const [open, setOpen] = useState(false);
  const evidenceId = useId();
  const evidence = decision.evidence ?? [];
  const hasRead = decision.health_score != null || decision.failure_risk != null;

  return (
    <section
      data-testid="decision-summary"
      aria-labelledby={`${evidenceId}-h`}
      className={cx(
        'flex flex-col gap-3 rounded-lg border border-border bg-surface-2 p-4',
        className,
      )}
    >
      <h2 id={`${evidenceId}-h`} className="m-0 text-title text-primary">
        Decision summary
      </h2>

      {hasRead ? (
        <div data-testid="decision-risk-line" className="flex flex-wrap items-center gap-3">
          {decision.health_score != null ? (
            <HealthScore score={decision.health_score} size="full" />
          ) : null}
          {decision.failure_risk ? <RiskBadge risk={decision.failure_risk} /> : null}
        </div>
      ) : null}

      {decision.root_cause ? (
        <div data-testid="decision-cause" className="flex flex-col gap-0.5">
          <p className="m-0 text-body-strong text-primary">Probable cause</p>
          <p className="m-0 text-body text-primary">{decision.root_cause}</p>
        </div>
      ) : null}

      {decision.recommended_action ? (
        <div data-testid="decision-action" className="flex flex-col gap-0.5">
          <p className="m-0 text-body-strong text-primary">Recommended action</p>
          <p className="m-0 text-body text-primary">{decision.recommended_action}</p>
        </div>
      ) : null}

      {evidence.length > 0 ? (
        <>
          <button
            type="button"
            data-testid="decision-evidence-toggle"
            aria-expanded={open}
            aria-controls={evidenceId}
            onClick={() => setOpen((o) => !o)}
            className={cx(
              'min-h-tap self-start rounded-sm bg-transparent p-0 text-left text-body-strong text-primary underline underline-offset-4',
              focusRing,
            )}
          >
            {decision.evidence_summary} <span aria-hidden="true">{open ? '▾' : '▸'}</span>
            <span className="sr-only">{open ? '. Hide the evidence' : '. Show the evidence'}</span>
          </button>
          <ul
            id={evidenceId}
            hidden={!open}
            data-testid="decision-evidence"
            className="m-0 flex list-none flex-col gap-1.5 p-0"
          >
            {evidence.map((e, i) => (
              <li key={`${e.kind}-${i}`} className="text-body text-secondary">
                {e.summary}
                {e.at ? ` · ${ageLabel(e.at, now)}` : ''}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="m-0 text-body text-secondary">{decision.evidence_summary}</p>
      )}
    </section>
  );
}
