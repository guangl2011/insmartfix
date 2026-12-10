import { Button } from './Button';

export interface AcceptDeclineActionsProps {
  woId: string;
  /** Exactly one Accept per view is the brand primary (design §3.6): the top offer's. */
  primary: boolean;
  accepting: boolean;
  /** Read-only: offline, or another action is in flight. */
  disabled: boolean;
  onAccept: (woId: string) => void;
  onDecline: (woId: string) => void;
}

/** Decline (quiet) and Accept for an offer card (design §6.2, FR-4.1). */
export function AcceptDeclineActions({
  woId,
  primary,
  accepting,
  disabled,
  onAccept,
  onDecline,
}: AcceptDeclineActionsProps) {
  return (
    <>
      <Button
        variant="quiet"
        data-testid={`offer-${woId}-decline`}
        disabled={disabled || accepting}
        onClick={() => onDecline(woId)}
      >
        Decline
      </Button>
      <Button
        variant={primary ? 'primary' : 'secondary'}
        data-testid={`offer-${woId}-accept`}
        aria-label={accepting ? 'Accepting' : 'Accept offer'}
        busy={accepting}
        busyLabel="Accepting…"
        disabled={disabled}
        onClick={() => onAccept(woId)}
      >
        Accept
      </Button>
    </>
  );
}
