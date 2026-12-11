import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { components } from '@insmartfix/contracts';
import {
  DecisionSummaryCard,
  NO_HISTORY_COPY,
  NoHistoryPanel,
  PreDiagnosticPacket,
  StickyActionBar,
  ageLabel,
  percent,
} from '../src';
import { axeViolations } from './axe';

type Decision = components['schemas']['Decision'];
type Packet = components['schemas']['Packet'];

const NOW = Date.parse('2026-12-10T12:00:00Z');
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

const decision: Decision = {
  health_score: 44,
  failure_risk: 'HIGH',
  root_cause: 'Compressor contactor failing',
  recommended_action: 'Replace contactor; verify phase balance',
  evidence_summary: 'Based on 3 recent events + 2 active insights',
  evidence: [
    { kind: 'event', summary: 'Short-cycling logged', at: iso(NOW - 2 * DAY) },
    { kind: 'insight', summary: 'Tends to short-cycle in summer peak', at: null },
  ],
} as Decision;

const packet: Packet = {
  asset_identity: {
    name: 'RTU-04',
    subtype: 'RTU',
    make: 'Carrier',
    model: '48TC',
    install_year: 2016,
    location: 'Roof',
    duty: 'Comfort cooling',
  },
  recent_events: [{ at: iso(NOW - DAY), kind: 'alarm', summary: 'High discharge temp' }],
  recent_maintenance: [
    { at: iso(NOW - 90 * DAY), summary: 'Filter change', performed_by: 'J. Ortiz' },
  ],
  active_insights: [{ summary: 'Short-cycles at peak', confidence: 0.72 }],
  predicted_parts: [{ description: 'Contactor 40A', part_code: 'C-40', qty: 1, likelihood: 0.8 }],
} as Packet;

describe('T-WO-1: DecisionSummaryCard (FR-3.2)', () => {
  it('shows health (number and label), risk (label), cause and action', () => {
    render(<DecisionSummaryCard decision={decision} now={NOW} />);
    const risk = screen.getByTestId('decision-risk-line');
    expect(risk).toHaveTextContent('Health 44');
    expect(risk).toHaveTextContent('High risk');
    expect(screen.getByTestId('decision-cause')).toHaveTextContent('Compressor contactor failing');
    expect(screen.getByTestId('decision-action')).toHaveTextContent('Replace contactor');
  });

  it('the confidence line expands to the evidence and collapses again', async () => {
    const user = userEvent.setup();
    render(<DecisionSummaryCard decision={decision} now={NOW} />);
    const toggle = screen.getByTestId('decision-evidence-toggle');
    expect(toggle).toHaveTextContent('Based on 3 recent events + 2 active insights');
    // NFR-4: one teal per view. The confidence line is neutral and underlined, not teal.
    expect(toggle.className).not.toMatch(/brand/);
    expect(toggle).toHaveClass('underline', 'text-primary');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('decision-evidence')).not.toBeVisible();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByTestId('decision-evidence');
    expect(list).toBeVisible();
    expect(within(list).getByText('Short-cycling logged · 2 days ago')).toBeInTheDocument();
    expect(within(list).getByText('Tends to short-cycle in summer peak')).toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('draws only what the engine provided (no fabricated cause) and a plain confidence line', () => {
    render(
      <DecisionSummaryCard
        decision={{ evidence_summary: 'No engine read yet', evidence: [] } as Decision}
        now={NOW}
      />,
    );
    expect(screen.queryByTestId('decision-risk-line')).not.toBeInTheDocument();
    expect(screen.queryByTestId('decision-cause')).not.toBeInTheDocument();
    expect(screen.queryByTestId('decision-action')).not.toBeInTheDocument();
    expect(screen.queryByTestId('decision-evidence-toggle')).not.toBeInTheDocument();
    expect(screen.getByText('No engine read yet')).toBeInTheDocument();
  });

  it('renders engine text as text, never HTML', () => {
    const evil = '<img src=x onerror="window.__pwned=1">';
    const { container } = render(
      <DecisionSummaryCard
        decision={{ ...decision, root_cause: evil, recommended_action: evil } as Decision}
        now={NOW}
      />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByTestId('decision-cause')).toHaveTextContent(evil);
  });

  it('is axe clean, expanded and collapsed', async () => {
    const user = userEvent.setup();
    const { container } = render(<DecisionSummaryCard decision={decision} now={NOW} />);
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByTestId('decision-evidence-toggle'));
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe('T-WO-2: PreDiagnosticPacket (FR-3.3)', () => {
  it('renders all five sections for a full packet', () => {
    render(<PreDiagnosticPacket packet={packet} now={NOW} />);
    expect(screen.getByTestId('packet-identity')).toHaveTextContent('RTU-04 · RTU');
    expect(screen.getByTestId('packet-identity')).toHaveTextContent('Carrier 48TC');
    expect(screen.getByTestId('packet-identity')).toHaveTextContent('Installed 2016');
    expect(screen.getByTestId('packet-events')).toHaveTextContent('High discharge temp');
    expect(screen.getByTestId('packet-events')).toHaveTextContent('alarm · yesterday');
    expect(screen.getByTestId('packet-maintenance')).toHaveTextContent('J. Ortiz · 3 months ago');
    expect(screen.getByTestId('packet-insights')).toHaveTextContent('72% confidence');
    expect(screen.getByTestId('packet-parts')).toHaveTextContent('1× Contactor 40A');
    expect(screen.getByTestId('packet-parts')).toHaveTextContent('C-40 · 80% likely');
  });

  it('omits empty sections instead of drawing empty boxes', () => {
    render(
      <PreDiagnosticPacket
        packet={{
          ...packet,
          recent_events: [],
          recent_maintenance: [],
          active_insights: [],
          predicted_parts: [],
          asset_identity: { name: 'AHU-NEW-01', subtype: 'AHU' },
        }}
        now={NOW}
      />,
    );
    expect(screen.getByTestId('packet-identity')).toBeInTheDocument();
    for (const id of ['events', 'maintenance', 'insights', 'parts'])
      expect(screen.queryByTestId(`packet-${id}`)).not.toBeInTheDocument();
  });

  it('renders performed_by and summaries as text, never HTML', () => {
    const evil = '<script>window.__pwned=1</script><b>x</b>';
    const { container } = render(
      <PreDiagnosticPacket
        packet={{
          ...packet,
          recent_maintenance: [{ at: iso(NOW), summary: evil, performed_by: evil }],
        }}
        now={NOW}
      />,
    );
    expect(container.querySelector('script, b')).toBeNull();
    expect(screen.getByTestId('packet-maintenance')).toHaveTextContent('<script>');
  });

  it('is axe clean', async () => {
    const { container } = render(<PreDiagnosticPacket packet={packet} now={NOW} />);
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe('T-WO-3: NoHistoryPanel (FR-3.4)', () => {
  it('shows the exact copy and nothing else', () => {
    const { container } = render(<NoHistoryPanel />);
    expect(NO_HISTORY_COPY).toBe(
      "No history on this asset yet. Proceed with the reported symptom and your own inspection — this job will start building the asset's record.",
    );
    expect(screen.getByTestId('packet-no-history')).toHaveTextContent(NO_HISTORY_COPY);
    expect(container.querySelectorAll('section')).toHaveLength(1);
  });
});

describe('T-WO-5: StickyActionBar (FR-3.7)', () => {
  it('holds exactly one brand primary, sticky at the bottom', () => {
    render(
      <StickyActionBar label="Accept" onPrimary={() => {}} secondary={<button>Decline</button>} />,
    );
    const bar = screen.getByTestId('action-bar');
    expect(bar).toHaveClass('sticky', 'bottom-0');
    expect(bar.querySelectorAll('[data-variant="primary"]')).toHaveLength(1);
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Accept');
  });

  it('shows the busy label, and renders disabled without a handler or when read-only', () => {
    const { rerender } = render(
      <StickyActionBar label="Accept" busy busyLabel="Accepting…" onPrimary={() => {}} />,
    );
    expect(screen.getByTestId('action-primary')).toHaveTextContent('Accepting…');
    expect(screen.getByTestId('action-primary')).toBeDisabled();
    rerender(<StickyActionBar label="Mark en route" />);
    expect(screen.getByTestId('action-primary')).toBeDisabled();
    rerender(<StickyActionBar label="Accept" disabled onPrimary={() => {}} />);
    expect(screen.getByTestId('action-primary')).toBeDisabled();
  });

  it('a neutral action is not the brand primary (design 7.1)', () => {
    render(<StickyActionBar label="Sign out" tone="neutral" onPrimary={() => {}} />);
    const bar = screen.getByTestId('action-bar');
    expect(bar.querySelectorAll('[data-variant="primary"]')).toHaveLength(0);
    expect(screen.getByTestId('action-primary')).toHaveAttribute('data-variant', 'secondary');
  });
});

describe('StickyActionBar hint', () => {
  it('ties a visible hint to the primary with aria-describedby', () => {
    render(<StickyActionBar label="Mark en route" hint="Not available on the web yet." />);
    const hint = screen.getByTestId('action-hint');
    expect(hint).toHaveTextContent('Not available on the web yet.');
    expect(screen.getByTestId('action-primary')).toHaveAttribute('aria-describedby', hint.id);
  });
});

describe('format helpers', () => {
  it('ageLabel and percent', () => {
    expect(ageLabel(iso(NOW), NOW)).toBe('today');
    expect(ageLabel(iso(NOW - DAY), NOW)).toBe('yesterday');
    expect(ageLabel(iso(NOW - 10 * DAY), NOW)).toBe('10 days ago');
    expect(ageLabel(iso(NOW - 400 * DAY), NOW)).toBe('13 months ago');
    expect(ageLabel(iso(NOW - 800 * DAY), NOW)).toBe('2 years ago');
    expect(ageLabel('nope', NOW)).toBe('');
    expect(percent(0.725)).toBe('73%');
  });
});
