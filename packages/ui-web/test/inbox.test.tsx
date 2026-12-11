import { render, screen, within } from '@testing-library/react';
import { formatSla } from '@insmartfix/core';
import type { OfferSummary } from '@insmartfix/contracts';
import { matchLabel, OfferCard, SlaCountdown } from '../src';
import { axeViolations } from './axe';

const offer: OfferSummary = {
  wo_id: '00000000-0000-4000-8000-000000000500',
  asset: { id: 'a1', name: 'RTU-04', subtype: 'RTU' },
  site: { name: 'Midtown Tower', location: 'Roof' },
  symptom: 'Discharge air too warm',
  wo_source: 'SMART_DISPATCH',
  dispatch_state: 'PENDING',
  lifecycle_stage: null,
  sla_deadline: '2026-12-10T12:12:00Z',
  match_score: 0.82,
  match_reason: 'x',
  teaser: { likely_cause: 'compressor contactor' },
  health_score: 44,
  failure_risk: 'HIGH',
  last_advanced_at: null,
} as unknown as OfferSummary;

const sla = (ms: number, serverExpired = false) => (
  <SlaCountdown data-testid="sla" display={formatSla(ms, { serverExpired })} />
);

describe('T-INBOX-2: OfferCard anatomy (FR-2.3)', () => {
  it('shows asset · site, symptom, teaser with match, risk and health, and the countdown', () => {
    render(
      <OfferCard
        offer={offer}
        variant="offer"
        href={`/jobs/${offer.wo_id}`}
        sla={sla(4 * 60_000)}
      />,
    );
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', `/jobs/${offer.wo_id}`);
    expect(link).toHaveTextContent('RTU-04 · Midtown Tower, Roof');
    expect(link).toHaveTextContent('Discharge air too warm');
    expect(link).toHaveTextContent('Likely: compressor contactor · 82% match');
    expect(screen.getByTestId('sla')).toHaveTextContent('4m left');
    const risk = screen.getByTestId(`offer-${offer.wo_id}-risk`);
    expect(risk).toHaveTextContent('High risk');
    expect(risk).toHaveTextContent('Health 44');
  });

  it('falls back to the match score alone when there is no likely cause', () => {
    render(
      <OfferCard
        offer={{ ...offer, teaser: { likely_cause: null } } as unknown as OfferSummary}
        variant="offer"
        href="/x"
      />,
    );
    expect(screen.getByRole('link')).toHaveTextContent('82% match');
    expect(screen.getByRole('link')).not.toHaveTextContent('Likely');
    expect(matchLabel(0.5)).toBe('50% match');
  });

  it('status color appears only inside the risk line (NFR-4)', () => {
    const { container } = render(
      <OfferCard offer={offer} variant="offer" href="/x" sla={sla(30_000)} />,
    );
    // eslint-disable-next-line insmartfix/no-status-color -- this test asserts the scale stays in the risk line
    const reserved = [...container.querySelectorAll<HTMLElement>('[style*="--status-"]')];
    expect(reserved.length).toBeGreaterThan(0);
    const risk = screen.getByTestId(`offer-${offer.wo_id}-risk`);
    for (const el of reserved) expect(risk).toContainElement(el);
    expect(container.innerHTML).not.toMatch(/(?:bg|text|border)-(?:red|amber|orange|green|status)/);
  });

  it('FR-2.8: an active card shows the lifecycle stage, links to the detail, and has no Accept or Decline', () => {
    const active = {
      ...offer,
      dispatch_state: 'IN_PROGRESS',
      lifecycle_stage: 'EN_ROUTE',
    } as unknown as OfferSummary;
    render(
      <OfferCard
        offer={active}
        variant="active"
        href="/x"
        sla={sla(4 * 60_000)}
        actions={<button>Accept</button>}
      />,
    );
    expect(screen.getByTestId(`offer-${offer.wo_id}-stage`)).toHaveTextContent('En route');
    expect(screen.queryByTestId('sla')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    expect(screen.getByTestId(`offer-${offer.wo_id}-stage`)).toHaveAttribute(
      'data-tone',
      'neutral',
    );
  });

  it('renders the actions row for offers and dims the card read-only when offline', () => {
    const { rerender } = render(
      <OfferCard offer={offer} variant="offer" href="/x" actions={<button>Accept</button>} />,
    );
    expect(screen.getByRole('button', { name: 'Accept' })).toBeInTheDocument();
    expect(screen.getByTestId(`offer-${offer.wo_id}`)).not.toHaveAttribute('data-dimmed');
    rerender(
      <OfferCard
        offer={offer}
        variant="offer"
        href="/x"
        dimmed
        actions={<button>Accept</button>}
      />,
    );
    expect(screen.getByTestId(`offer-${offer.wo_id}`)).toHaveAttribute('data-dimmed', 'true');
    // the card link stays usable offline: no aria-disabled on the card or the link
    expect(screen.getByTestId(`offer-${offer.wo_id}`)).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('link')).toBeEnabled();
    // T-A11Y-1 (NFR-3): dim by surface, never by whole-card opacity (it fails AA contrast).
    const card = screen.getByTestId(`offer-${offer.wo_id}`);
    expect(card).toHaveClass('bg-surface-1');
    expect(card.className).not.toMatch(/opacity-/);
  });

  it('T-ERGO-1: the card link is a >= 44 px target; axe is clean', async () => {
    const { container } = render(
      <OfferCard offer={offer} variant="offer" href="/x" sla={sla(4 * 60_000)} />,
    );
    expect(screen.getByRole('link').className).toMatch(/min-h-tap/);
    expect(await axeViolations(container)).toEqual([]);
  });

  it('uses a custom link component for client-side navigation', () => {
    const Link = ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
      <a data-custom href={href} {...p}>
        {children}
      </a>
    );
    render(<OfferCard offer={offer} variant="offer" href="/x" linkAs={Link} />);
    expect(screen.getByRole('link')).toHaveAttribute('data-custom');
  });
});

describe('SlaCountdown (FR-2.4, T-A11Y-2): non-color urgency', () => {
  it.each([
    [12 * 60_000, '12m left', 'text-body', false],
    [4 * 60_000, '4m left', 'text-body-strong', false],
    [45_000, '45s left', 'font-extrabold', true],
    [0, 'Expiring', 'font-extrabold', false],
  ])('%i ms -> %s', (ms, label, weight, pulse) => {
    const { container } = render(sla(ms));
    expect(screen.getByTestId('sla')).toHaveTextContent(label);
    expect(container.querySelector(`.${weight}`)).not.toBeNull();
    expect(!!container.querySelector('.motion-safe\\:animate-pulse')).toBe(pulse);
    expect(container.innerHTML).not.toMatch(/red|amber|orange|status/);
  });

  it('server-expired reads Expired, muted, with no glyph', () => {
    render(sla(60_000, true));
    const el = screen.getByTestId('sla');
    expect(el).toHaveTextContent('Expired');
    expect(el).toHaveTextContent('Offer expired');
    expect(el).toHaveClass('text-secondary');
    expect(el).not.toHaveTextContent('⟡');
  });

  it('T-A11Y-2: the spoken label replaces the visible text; the live region is polite, off in the last minute', () => {
    const { rerender } = render(sla(4 * 60_000));
    const el = screen.getByTestId('sla');
    expect(within(el).getByText('Time to accept: 4 minutes left')).toHaveClass('sr-only');
    expect(el.querySelector('[aria-hidden="true"]')).toHaveTextContent('4m left');
    expect(el).toHaveAttribute('aria-live', 'polite');
    rerender(sla(30_000));
    expect(screen.getByTestId('sla')).toHaveAttribute('aria-live', 'off');
  });
});
