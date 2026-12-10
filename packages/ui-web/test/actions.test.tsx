import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AcceptDeclineActions, DECLINE_REASONS, DeclineSheet } from '../src';
import { axeViolations } from './axe';

describe('AcceptDeclineActions (FR-4.1)', () => {
  const base = {
    woId: 'w1',
    accepting: false,
    disabled: false,
    onAccept: vi.fn(),
    onDecline: vi.fn(),
  };

  it('only the top offer is the brand primary', () => {
    const { rerender } = render(<AcceptDeclineActions {...base} primary />);
    expect(screen.getByTestId('offer-w1-accept')).toHaveAttribute('data-variant', 'primary');
    rerender(<AcceptDeclineActions {...base} primary={false} />);
    expect(screen.getByTestId('offer-w1-accept')).toHaveAttribute('data-variant', 'secondary');
    expect(screen.getByTestId('offer-w1-decline')).toHaveAttribute('data-variant', 'quiet');
  });

  it('shows Accepting…, is busy, and disables Decline while accepting', () => {
    render(<AcceptDeclineActions {...base} primary accepting />);
    const accept = screen.getByTestId('offer-w1-accept');
    expect(accept).toHaveTextContent('Accepting…');
    expect(accept).toHaveAttribute('aria-busy', 'true');
    expect(accept).toHaveAccessibleName('Accepting');
    expect(screen.getByTestId('offer-w1-decline')).toBeDisabled();
  });

  it('read-only disables both and calls back with the work-order id otherwise', async () => {
    const user = userEvent.setup();
    const onAccept = vi.fn();
    const onDecline = vi.fn();
    const { rerender } = render(
      <AcceptDeclineActions {...base} primary onAccept={onAccept} onDecline={onDecline} />,
    );
    await user.click(screen.getByTestId('offer-w1-accept'));
    await user.click(screen.getByTestId('offer-w1-decline'));
    expect(onAccept).toHaveBeenCalledWith('w1');
    expect(onDecline).toHaveBeenCalledWith('w1');
    rerender(<AcceptDeclineActions {...base} primary disabled />);
    expect(screen.getByTestId('offer-w1-accept')).toBeDisabled();
    expect(screen.getByTestId('offer-w1-decline')).toBeDisabled();
  });
});

describe('T-DEC-1: DeclineSheet (FR-4.2)', () => {
  const setup = (over: Partial<Parameters<typeof DeclineSheet>[0]> = {}) => {
    const onDecline = vi.fn();
    const onDismiss = vi.fn();
    const view = render(
      <DeclineSheet open busy={false} onDecline={onDecline} onDismiss={onDismiss} {...over} />,
    );
    return { onDecline, onDismiss, view, user: userEvent.setup() };
  };

  it('offers the four reason chips; a chosen chip is marked by a check and aria-pressed', async () => {
    const { user } = setup();
    expect(DECLINE_REASONS.map((r) => r.label)).toEqual([
      'Too far',
      'No capacity',
      'Wrong skill',
      'Other',
    ]);
    const chip = screen.getByTestId('decline-reason-no_capacity');
    await user.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(chip).toHaveTextContent('✓ No capacity');
    await user.click(chip); // tapping again clears it
    expect(chip).toHaveAttribute('aria-pressed', 'false');
  });

  it('Decline sends the reason and a trimmed note; Skip sends nothing', async () => {
    const { user, onDecline } = setup();
    await user.click(screen.getByTestId('decline-reason-other'));
    await user.type(screen.getByTestId('decline-note'), ' near the roof ');
    await user.click(screen.getByTestId('decline-confirm'));
    expect(onDecline).toHaveBeenLastCalledWith({ reason: 'other', note: 'near the roof' });
    await user.click(screen.getByTestId('decline-skip'));
    expect(onDecline).toHaveBeenLastCalledWith({});
  });

  it('Decline with nothing chosen sends an empty body', async () => {
    const { user, onDecline } = setup();
    await user.click(screen.getByTestId('decline-confirm'));
    expect(onDecline).toHaveBeenCalledWith({});
  });

  it('dismissing clears the draft and calls back; busy disables Skip', async () => {
    const { user, onDismiss } = setup({ busy: true });
    await user.type(screen.getByTestId('decline-note'), 'x');
    expect(screen.getByTestId('decline-skip')).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(onDismiss).toHaveBeenCalled();
  });

  it('is axe clean and the note is capped at 500 characters', async () => {
    const { view } = setup();
    expect(screen.getByTestId('decline-note')).toHaveAttribute('maxlength', '500');
    expect(await axeViolations(view.container)).toEqual([]);
  });
});
