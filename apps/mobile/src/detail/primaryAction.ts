/**
 * The single primary action of the sticky bar for a work order's state (FR-3.7, T-WO-5):
 * Accept → Mark en route → Mark arrived → Start completion. Completed (or not yet / no longer the
 * caller's) work orders have none. Pure, so it can be tested as a table.
 */
import type { components } from '@insmartfix/contracts';

type WorkOrderDetail = components['schemas']['WorkOrderDetail'];

export type PrimaryActionKind = 'accept' | 'en_route' | 'arrived' | 'complete';

export interface PrimaryAction {
  kind: PrimaryActionKind;
  label: string;
}

export function primaryAction(
  wo: Pick<WorkOrderDetail, 'dispatch_state' | 'lifecycle_stage'>,
): PrimaryAction | null {
  switch (wo.dispatch_state) {
    case 'PENDING':
      return { kind: 'accept', label: 'Accept' };
    case 'ACCEPTED':
    case 'IN_PROGRESS':
      if (wo.lifecycle_stage === 'ARRIVED') return { kind: 'complete', label: 'Start completion' };
      if (wo.lifecycle_stage === 'EN_ROUTE') return { kind: 'arrived', label: 'Mark arrived' };
      return { kind: 'en_route', label: 'Mark en route' };
    default:
      return null;
  }
}
