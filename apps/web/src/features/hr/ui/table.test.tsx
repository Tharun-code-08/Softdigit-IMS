import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DataTable } from './table';

type Line = { id: string; name: string; open: boolean };
const rows: Line[] = [{ id: '1', name: 'Has something', open: true }, { id: '2', name: 'Has nothing', open: false }];

describe('DataTable rows', () => {
  it('opens only the rows that canOpen allows', () => {
    const onOpen = vi.fn();
    render(<DataTable caption="Lines" columns={[{ key: 'name', header: 'Name', cell: (row: Line) => row.name }]} rows={rows} rowKey={(row) => row.id} canOpen={(row) => row.open} onOpen={onOpen} />);
    const closed = screen.getByRole('row', { name: 'Has nothing' });
    expect(closed).not.toHaveAttribute('tabindex');
    fireEvent.click(screen.getByText('Has nothing'));
    fireEvent.keyDown(closed, { key: 'Enter' });
    expect(onOpen).not.toHaveBeenCalled();

    expect(screen.getByRole('row', { name: 'Has something' })).toHaveAttribute('tabindex', '0');
    fireEvent.click(screen.getByText('Has something'));
    expect(onOpen).toHaveBeenCalledWith(rows[0]);
  });
});
