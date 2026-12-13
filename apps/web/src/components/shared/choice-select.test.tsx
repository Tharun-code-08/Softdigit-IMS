import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { choose, optionsOf } from '@/test/choose';
import { ChoiceSelect, type Choice } from './choice-select';

const accounts: Choice[] = [
  { value: 'a', label: '1110 Cash' },
  { value: 'b', label: '1121 Bank' },
  { value: 'c', label: '4101 Sales', disabled: true },
];

function Field({ onPick, emptyLabel, search }: { onPick?: (v: string) => void; emptyLabel?: string; search?: string }) {
  const [value, setValue] = useState('');
  return (
    <ChoiceSelect
      aria-label="Ledger"
      emptyLabel={emptyLabel}
      search={search}
      value={value}
      onValueChange={(v) => {
        setValue(v);
        onPick?.(v);
      }}
      options={accounts}
    />
  );
}

const open = () => fireEvent.keyDown(screen.getByLabelText('Ledger'), { key: 'Enter' });

describe('ChoiceSelect', () => {
  it('picks an entry, and goes back to none through the empty entry', () => {
    const onPick = vi.fn();
    render(<Field onPick={onPick} emptyLabel="Choose a ledger" />);
    expect(screen.getByLabelText('Ledger')).toHaveTextContent('Choose a ledger');
    choose(screen.getByLabelText('Ledger'), '1121 Bank');
    expect(onPick).toHaveBeenLastCalledWith('b');
    expect(screen.getByLabelText('Ledger')).toHaveTextContent('1121 Bank');
    choose(screen.getByLabelText('Ledger'), 'Choose a ledger');
    expect(onPick).toHaveBeenLastCalledWith('');
  });

  it('offers no empty entry without one, and shows a closed entry as closed', () => {
    render(<Field />);
    expect(optionsOf(screen.getByLabelText('Ledger'))).toEqual(['1110 Cash', '1121 Bank', '4101 Sales']);
    open();
    expect(screen.getByRole('option', { name: '4101 Sales' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('narrows a long list as you type in its search box', () => {
    render(<Field search="accounts" emptyLabel="Choose a ledger" />);
    open();
    fireEvent.change(screen.getByRole('textbox', { name: /accounts/i }), { target: { value: 'ban' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['1121 Bank']);
  });

  it('puts typing on the list itself into the search box', () => {
    render(<Field search="accounts" />);
    open();
    for (const key of ['c', 'a', 's']) fireEvent.keyDown(screen.getByRole('listbox'), { key });
    expect(screen.getByRole('textbox', { name: /accounts/i })).toHaveValue('cas');
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Backspace' });
    expect(screen.getByRole('textbox', { name: /accounts/i })).toHaveValue('ca');
  });
});
