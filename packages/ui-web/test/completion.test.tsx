import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { emptyCompletionDraft, type CompletionDraft } from '@insmartfix/core';
import { COMPLETION_ERROR_IDS, CompletionForm, FailureCodePicker } from '../src';
import { axeViolations } from './axe';

const OPTIONS = [
  {
    code: 'A',
    subtype: 'RTU',
    component_group: 'Fan',
    label: 'Fan',
    predicted: true,
    display: 'Confirm: Fan',
  },
  {
    code: 'B',
    subtype: 'RTU',
    component_group: 'Comp',
    label: 'Comp',
    predicted: false,
    display: 'Comp',
  },
];

describe('FailureCodePicker (FR-7.1)', () => {
  const base = { options: OPTIONS, value: null, query: '', onQuery: () => {}, onSelect: () => {} };

  it('renders a radio list with the predicted code first and reports a choice', async () => {
    const onSelect = vi.fn();
    render(<FailureCodePicker {...base} onSelect={onSelect} value="B" />);
    const radios = screen.getAllByRole('radio');
    expect(radios[0]).toHaveTextContent('Confirm: Fan');
    expect(radios[1]).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(radios[0]!);
    expect(onSelect).toHaveBeenCalledWith('A');
  });

  it('shows loading, error with Retry, and empty states', async () => {
    const onRetry = vi.fn();
    const { rerender } = render(<FailureCodePicker {...base} loading />);
    expect(screen.getByTestId('failure-code-loading')).toBeInTheDocument();
    rerender(<FailureCodePicker {...base} failed onRetry={onRetry} />);
    await userEvent.click(screen.getByTestId('failure-code-retry'));
    expect(onRetry).toHaveBeenCalled();
    rerender(<FailureCodePicker {...base} options={[]} />);
    expect(screen.getByTestId('failure-code-empty')).toBeInTheDocument();
  });
});

describe('CompletionForm', () => {
  const draft = (over: Partial<CompletionDraft> = {}): CompletionDraft => ({
    ...emptyCompletionDraft('Marco'),
    ...over,
  });

  it('reports changes without validating and is axe clean with errors shown', async () => {
    const onChange = vi.fn();
    const { container } = render(
      <CompletionForm
        draft={draft({ parts_used: [{ description: '', qty: 1 }], labor_hours: 30 })}
        errors={{
          labor_hours: { code: 'out_of_range', message: 'Too many hours.' },
          'parts_used.0.description': { code: 'required', message: 'Describe the part.' },
          failure_code: { code: 'required', message: 'Choose the failure code you found.' },
          actual_fault_matched: { code: 'required', message: 'Say whether it matched.' },
        }}
        onChange={onChange}
        picker={<p>picker</p>}
      />,
    );
    expect(screen.getByTestId('error-labor_hours')).toHaveTextContent('Too many hours.');
    expect(screen.getByTestId('error-failure_code')).toBeInTheDocument();
    expect(screen.getByTestId('error-actual_fault_matched')).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
    expect(screen.getByRole('radiogroup', { name: /Did the fault match/ })).toHaveAttribute(
      'aria-describedby',
      COMPLETION_ERROR_IDS.matched,
    );
    expect(document.getElementById(COMPLETION_ERROR_IDS.failureCode)).toHaveTextContent(
      'Choose the failure code',
    );
    await userEvent.click(screen.getByTestId('matched-no'));
    expect(onChange).toHaveBeenCalledWith({ actual_fault_matched: false });
    await userEvent.type(screen.getByTestId('notes'), 'x');
    expect(onChange).toHaveBeenCalledWith({ notes: 'x' });
  });

  it('disables every field when disabled and caps parts', () => {
    render(
      <CompletionForm
        draft={draft({
          parts_used: Array.from({ length: 50 }, () => ({ description: 'p', qty: 1 })),
        })}
        errors={{ parts_used: { code: 'too_many', message: 'Up to 50 parts.' } }}
        onChange={() => {}}
        picker={null}
        disabled
      />,
    );
    expect(screen.getByTestId('notes')).toBeDisabled();
    expect(screen.getByTestId('add-part')).toBeDisabled();
  });
});
