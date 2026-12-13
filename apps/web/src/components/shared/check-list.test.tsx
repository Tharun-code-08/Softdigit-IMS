import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CheckList } from './check-list';

const options = [
  { value: 'a', label: '4101 Sales' },
  { value: 'b', label: '5111 Cost of Goods Sold' },
  { value: 'c', label: '5201 Rent' },
];

function List({ onChange, search }: { onChange: (v: string[]) => void; search?: boolean }) {
  const [chosen, setChosen] = useState<string[]>([]);
  return (
    <CheckList
      label="Row 1 accounts"
      caption="Accounts"
      search={search}
      options={options}
      chosen={chosen}
      onChange={(v) => {
        setChosen(v);
        onChange(v);
      }}
    />
  );
}

describe('CheckList', () => {
  it('keeps the list order whatever order is ticked, counts the ticks and unticks', () => {
    const onChange = vi.fn();
    render(<List onChange={onChange} />);
    expect(screen.getByRole('group', { name: 'Row 1 accounts' })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('5201 Rent'));
    fireEvent.click(screen.getByLabelText('4101 Sales'));
    expect(onChange).toHaveBeenLastCalledWith(['a', 'c']);
    expect(screen.getByText('Accounts (2 chosen)')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('5201 Rent'));
    expect(onChange).toHaveBeenLastCalledWith(['a']);
  });

  it('narrows by search without losing what is ticked, and says when nothing matches', () => {
    const onChange = vi.fn();
    render(<List onChange={onChange} search />);
    fireEvent.click(screen.getByLabelText('4101 Sales'));
    const search = screen.getByRole('textbox', { name: 'Search Row 1 accounts' });
    fireEvent.change(search, { target: { value: 'rent' } });
    expect(screen.queryByLabelText('4101 Sales')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('5201 Rent'));
    expect(onChange).toHaveBeenLastCalledWith(['a', 'c']);
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText('Nothing matches.')).toBeInTheDocument();
  });
});
