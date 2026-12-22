import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { choose } from '@/test/choose';
import { Dialog } from './Dialog';
import { Select } from './Select';

function Plans({ start = '', onPick = () => {} }: { start?: string; onPick?: (value: string) => void }) {
  const [plan, setPlan] = useState(start);
  return (
    <label>
      Plan
      <Select
        value={plan}
        onChange={(event) => {
          setPlan(event.target.value);
          onPick(event.target.value);
        }}
      >
        <option value="">All plans</option>
        <optgroup label="Paid">
          {['PRO', 'PLUS'].map((key) => (
            <option key={key} value={key}>
              Plan {key}
            </option>
          ))}
        </optgroup>
        <option>Other</option>
      </Select>
    </label>
  );
}

describe('Select', () => {
  it('is named by its label alone and shows the chosen option', () => {
    render(<Plans start="PRO" />);
    const control = screen.getByRole('combobox', { name: 'Plan' });
    expect(control).toHaveTextContent('Plan PRO');
    expect(control).toHaveAttribute('data-value', 'PRO');
    expect(screen.getByLabelText('Plan')).toBe(control);
  });

  it('gives the picked value back, including the empty one and an option without a value', async () => {
    const onPick = vi.fn();
    render(<Plans onPick={onPick} />);
    const control = screen.getByRole('combobox', { name: 'Plan' });
    await choose(control, 'Plan PLUS');
    await choose(control, 'All plans');
    await choose(control, 'Other');
    expect(onPick.mock.calls).toEqual([['PLUS'], [''], ['Other']]);
  });

  it('shows the first option for a value that matches none, as a native select does', () => {
    render(<Plans start="GONE" />);
    expect(screen.getByRole('combobox', { name: 'Plan' })).toHaveTextContent('All plans');
  });

  it('closes on Escape without closing the dialog around it', async () => {
    const onClose = vi.fn();
    render(
      <Dialog title="Change plan" onClose={onClose}>
        <Plans />
      </Dialog>,
    );
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Plan' }), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Other' }), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
