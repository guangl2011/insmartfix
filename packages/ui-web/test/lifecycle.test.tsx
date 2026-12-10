import { act, fireEvent, render, screen } from '@testing-library/react';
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
      expect(screen.getByTestId('undo-notice')).toHaveTextContent('Marked arrived.');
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

  it('calls back on Undo, shows busy, and is cleaned up on unmount (no late expire)', () => {
    // Fake timers: a real 50 ms window races with a slow CI runner (expire fires before unmount).
    vi.useFakeTimers();
    try {
      const onUndo = vi.fn();
      const onExpire = vi.fn();
      const { rerender, unmount } = render(
        <UndoNotice message="m" onUndo={onUndo} onExpire={onExpire} windowMs={50} />,
      );
      fireEvent.click(screen.getByTestId('undo'));
      expect(onUndo).toHaveBeenCalled();
      rerender(<UndoNotice message="m" busy onUndo={onUndo} onExpire={onExpire} windowMs={50} />);
      expect(screen.getByTestId('undo')).toHaveAttribute('aria-busy', 'true');
      unmount();
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(onExpire).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('StickyActionBar notice', () => {
  it('renders the notice above the buttons', () => {
    render(<StickyActionBar label="Mark arrived" notice={<p data-testid="n">Marked.</p>} />);
    expect(screen.getByTestId('action-bar')).toContainElement(screen.getByTestId('n'));
  });
});

describe('LifecycleTracker accessible name', () => {
  it.each([
    [null, false, 'Not started. Steps: En route, Arrived, Complete'],
    ['EN_ROUTE', false, 'Step 1 of 3: En route. Steps: En route, Arrived, Complete'],
    ['ARRIVED', false, 'Step 2 of 3: Arrived. Steps: En route, Arrived, Complete'],
  ] as const)('stage %s -> label', (stage, completed, label) => {
    render(<LifecycleTracker stage={stage} completed={completed} />);
    expect(screen.getByTestId('lifecycle-tracker')).toHaveAccessibleName(label);
  });
});

describe('StickyActionBar live region and height', () => {
  it('keeps one persistent status region holding the hint', () => {
    const { rerender } = render(<StickyActionBar label="Go" />);
    const region = screen.getByTestId('action-bar').querySelector('[role="status"]');
    expect(region).not.toBeNull();
    rerender(<StickyActionBar label="Go" hint="Mark arrived? This is logged." />);
    expect(screen.getByTestId('action-bar').querySelector('[role="status"]')).toBe(region);
    expect(region).toContainElement(screen.getByTestId('action-hint'));
  });

  it('reports its height through onHeight', () => {
    const original = globalThis.ResizeObserver;
    let cb: () => void = () => {};
    globalThis.ResizeObserver = class {
      constructor(fn: () => void) {
        cb = fn;
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver;
    try {
      const onHeight = vi.fn();
      render(<StickyActionBar label="Go" onHeight={onHeight} />);
      cb();
      expect(onHeight).toHaveBeenCalled();
    } finally {
      globalThis.ResizeObserver = original;
    }
  });
});

describe('Toast offset', () => {
  it('lifts above the action bar when given a height', async () => {
    const { Toast } = await import('../src');
    render(<Toast message="Saved" onHide={() => {}} bottomOffsetPx={120} />);
    expect(screen.getByTestId('toast').parentElement).toHaveStyle({ bottom: '120px' });
  });
});
