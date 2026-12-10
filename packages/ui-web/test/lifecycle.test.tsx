import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LifecycleTracker, StickyActionBar, UNDO_WINDOW_MS, UndoNotice } from '../src';
import { axeViolations } from './axe';

describe('LifecycleTracker (FR-6.1)', () => {
  const states = (el: HTMLElement) =>
    [...el.querySelectorAll('li')].map((li) => li.getAttribute('data-state'));

  it.each([
    [null, false, ['upcoming', 'upcoming', 'upcoming']],
    ['EN_ROUTE', false, ['current', 'upcoming', 'upcoming']],
    ['ARRIVED', false, ['done', 'current', 'upcoming']],
    [null, true, ['done', 'done', 'done']],
  ] as const)('stage %s completed=%s -> %j', (stage, completed, expected) => {
    render(<LifecycleTracker stage={stage} completed={completed} />);
    expect(states(screen.getByTestId('lifecycle-tracker'))).toEqual(expected);
  });

  it('marks only the current step with aria-current, speaks the state, and is axe clean', async () => {
    const { container } = render(<LifecycleTracker stage="ARRIVED" />);
    expect(container.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    expect(container).toHaveTextContent('En route, done');
    expect(container).toHaveTextContent('Arrived, current step');
    expect(container).toHaveTextContent('Complete, not yet');
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe('UndoNotice (FR-6.2)', () => {
  it('has a polite Undo button and expires after the 10 s window', () => {
    vi.useFakeTimers();
    try {
      const onExpire = vi.fn();
      render(<UndoNotice message="Marked arrived." onUndo={() => {}} onExpire={onExpire} />);
      expect(UNDO_WINDOW_MS).toBe(10_000);
      expect(screen.getByRole('status')).toHaveTextContent('Marked arrived.');
      act(() => {
        vi.advanceTimersByTime(UNDO_WINDOW_MS - 1);
      });
      expect(onExpire).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(2);
      });
      expect(onExpire).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('calls back on Undo, shows busy, and is cleaned up on unmount (no late expire)', async () => {
    const onUndo = vi.fn();
    const onExpire = vi.fn();
    const { rerender, unmount } = render(
      <UndoNotice message="m" onUndo={onUndo} onExpire={onExpire} windowMs={50} />,
    );
    await userEvent.click(screen.getByTestId('undo'));
    expect(onUndo).toHaveBeenCalled();
    rerender(<UndoNotice message="m" busy onUndo={onUndo} onExpire={onExpire} windowMs={50} />);
    expect(screen.getByTestId('undo')).toHaveAttribute('aria-busy', 'true');
    unmount();
    await new Promise((r) => setTimeout(r, 80));
    expect(onExpire).not.toHaveBeenCalled();
  });
});

describe('StickyActionBar notice', () => {
  it('renders the notice above the buttons', () => {
    render(<StickyActionBar label="Mark arrived" notice={<p data-testid="n">Marked.</p>} />);
    expect(screen.getByTestId('action-bar')).toContainElement(screen.getByTestId('n'));
  });
});
