import type { ElementType, ReactNode } from 'react';
import type { OfferSummary } from '@insmartfix/contracts';
import { cx, focusRing } from './cx';
import { HealthScore } from './HealthScore';
import { RiskBadge } from './RiskBadge';
import { dispatchLabel, StatusChip } from './StatusChip';

/** "82% match" from the caller's own 0 to 1 match score. */
export const matchLabel = (score: number) => `${Math.round(score * 100)}% match`;

export interface OfferCardProps {
  offer: OfferSummary;
  variant: 'offer' | 'active';
  /** Work-order detail URL; the card body is the link. */
  href: string;
  /** Link component (e.g. Next's `Link`) for client-side navigation. Default `a`. */
  linkAs?: ElementType;
  /** The SLA countdown for offers (the caller supplies the live, server-clock one). */
  sla?: ReactNode;
  /** Accept / Decline row (M4-T6). Active jobs never get one (FR-2.8). */
  actions?: ReactNode;
  /** Read-only and dimmed while offline (design §6.2). */
  dimmed?: boolean;
  className?: string;
  'data-testid'?: string;
}

/**
 * Offer / active-job card (design §6.2, FR-2.3, FR-2.8). The risk line is the ONLY place the
 * reserved status scale appears, always with text; the stage chip and the countdown stay neutral.
 */
export function OfferCard({
  offer,
  variant,
  href,
  linkAs: Link = 'a',
  sla,
  actions,
  dimmed = false,
  className,
  ...rest
}: OfferCardProps) {
  const where = `${offer.site.name}, ${offer.site.location}`;
  const likely = offer.teaser.likely_cause;
  const teaser = likely
    ? `Likely: ${likely} · ${matchLabel(offer.match_score)}`
    : matchLabel(offer.match_score);
  const hasRisk = offer.failure_risk != null || offer.health_score != null;

  return (
    <article
      data-testid={rest['data-testid'] ?? `offer-${offer.wo_id}`}
      data-variant={variant}
      // Not `aria-disabled`: the link still works offline (it opens the last packet), and an
      // aria-disabled ancestor makes assistive tech and automation treat that link as disabled.
      data-dimmed={dimmed || undefined}
      className={cx(
        'flex flex-col gap-3 rounded-lg border border-border p-4',
        // Offline dims by surface only: whole-card opacity blends text toward the page and fails
        // AA contrast (T-A11Y-1), while the muted surface keeps every text token at full strength.
        dimmed ? 'bg-surface-1' : 'bg-surface-2',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <Link
          href={href}
          className={cx(
            'flex min-h-tap min-w-0 flex-1 flex-col gap-1 rounded-sm text-primary no-underline',
            focusRing,
          )}
        >
          <span className="text-body-strong">
            {offer.asset.name} · {where}
          </span>
          <span className="text-body">{offer.symptom}</span>
          <span className="text-body text-secondary">{teaser}</span>
        </Link>
        {variant === 'offer' ? sla : null}
      </div>

      {variant === 'active' ? (
        <div>
          <StatusChip
            data-testid={`offer-${offer.wo_id}-stage`}
            label={dispatchLabel(offer.dispatch_state, offer.lifecycle_stage)}
          />
        </div>
      ) : null}

      {hasRisk ? (
        <div
          data-testid={`offer-${offer.wo_id}-risk`}
          className="flex flex-wrap items-center gap-3"
        >
          {offer.failure_risk ? <RiskBadge risk={offer.failure_risk} /> : null}
          {offer.health_score != null ? <HealthScore score={offer.health_score} /> : null}
        </div>
      ) : null}

      {variant === 'offer' && actions ? (
        <div className="flex justify-end gap-3">{actions}</div>
      ) : null}
    </article>
  );
}
