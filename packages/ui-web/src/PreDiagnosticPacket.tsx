import type { ReactNode } from 'react';
import type { components } from '@insmartfix/contracts';
import { cx } from './cx';
import { ageLabel, percent } from './format';

type Packet = components['schemas']['Packet'];

/** Exact copy from design §6.3 / FR-3.4. */
export const NO_HISTORY_COPY =
  "No history on this asset yet. Proceed with the reported symptom and your own inspection — this job will start building the asset's record.";

function Section({
  title,
  testId,
  children,
}: {
  title: string;
  testId: string;
  children: ReactNode;
}) {
  return (
    <section
      data-testid={testId}
      aria-label={title}
      className="flex flex-col gap-2.5 rounded-lg border border-border bg-surface-2 p-4"
    >
      <h2 className="m-0 text-title text-primary">{title}</h2>
      {children}
    </section>
  );
}

/** The honest fallback when `pre_diagnostic_available` is false: no empty boxes, no cause. */
export function NoHistoryPanel({ className }: { className?: string }) {
  return (
    <section
      data-testid="packet-no-history"
      aria-label="No history on this asset"
      className={cx('rounded-lg border border-border-strong bg-surface-1 p-4', className)}
    >
      <p className="m-0 text-body text-primary">{NO_HISTORY_COPY}</p>
    </section>
  );
}

export interface PreDiagnosticPacketProps {
  packet: Packet;
  /** Server-clock "now" (ms), for the ages. */
  now: number;
}

/**
 * Pre-diagnostic packet (design §6.3.c, FR-3.3, T-WO-2): asset identity, recent events, recent
 * maintenance, active insights, predicted parts. A section with nothing in it is not drawn. Every
 * value, including `performed_by`, is rendered as text, never HTML.
 */
export function PreDiagnosticPacket({ packet, now }: PreDiagnosticPacketProps) {
  const id = packet.asset_identity;
  const identity = [
    id.make || id.model ? [id.make, id.model].filter(Boolean).join(' ') : null,
    id.install_year ? `Installed ${id.install_year}` : null,
    id.location ?? null,
    id.duty ?? null,
  ].filter((v): v is string => !!v);

  return (
    <>
      <Section title="Asset" testId="packet-identity">
        <p className="m-0 text-body-strong text-primary">
          {id.name} · {id.subtype}
        </p>
        {identity.map((line) => (
          <p key={line} className="m-0 text-body text-secondary">
            {line}
          </p>
        ))}
      </Section>

      {packet.recent_events.length > 0 ? (
        <Section title="Recent events" testId="packet-events">
          {packet.recent_events.map((e, i) => (
            <div key={`${e.at}-${i}`} className="flex flex-col gap-0.5">
              <p className="m-0 text-body text-primary">{e.summary}</p>
              <p className="m-0 text-body text-secondary">
                {e.kind} · {ageLabel(e.at, now)}
              </p>
            </div>
          ))}
        </Section>
      ) : null}

      {packet.recent_maintenance.length > 0 ? (
        <Section title="Recent maintenance" testId="packet-maintenance">
          {packet.recent_maintenance.map((m, i) => (
            <div key={`${m.at}-${i}`} className="flex flex-col gap-0.5">
              <p className="m-0 text-body text-primary">{m.summary}</p>
              <p className="m-0 text-body text-secondary">
                {m.performed_by ? `${m.performed_by} · ` : ''}
                {ageLabel(m.at, now)}
              </p>
            </div>
          ))}
        </Section>
      ) : null}

      {packet.active_insights.length > 0 ? (
        <Section title="Active insights" testId="packet-insights">
          {packet.active_insights.map((s, i) => (
            <div key={i} className="flex flex-col gap-0.5">
              <p className="m-0 text-body text-primary">{s.summary}</p>
              {s.confidence != null ? (
                <p className="m-0 text-body text-secondary">{percent(s.confidence)} confidence</p>
              ) : null}
            </div>
          ))}
        </Section>
      ) : null}

      {packet.predicted_parts.length > 0 ? (
        <Section title="Predicted parts" testId="packet-parts">
          {packet.predicted_parts.map((p, i) => (
            <div key={`${p.part_code ?? p.description}-${i}`} className="flex flex-col gap-0.5">
              <p className="m-0 text-body text-primary">
                {p.qty}× {p.description}
              </p>
              <p className="m-0 text-body text-secondary">
                {[p.part_code, p.likelihood != null ? `${percent(p.likelihood)} likely` : null]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          ))}
        </Section>
      ) : null}
    </>
  );
}
