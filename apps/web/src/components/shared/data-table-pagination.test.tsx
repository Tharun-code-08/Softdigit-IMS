import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DataTablePagination } from './data-table-pagination';

describe('DataTablePagination', () => {
  it('shows the rows-per-page picker when the page size can change', () => {
    render(<DataTablePagination page={1} totalPages={3} total={25} limit={10} onPageChange={vi.fn()} onLimitChange={vi.fn()} />);
    expect(screen.getByRole('combobox', { name: 'Rows per page' })).toBeInTheDocument();
  });

  it('keeps a fixed page size without the picker, and still pages', () => {
    const onPageChange = vi.fn();
    render(<DataTablePagination page={1} totalPages={3} total={25} limit={10} onPageChange={onPageChange} />);
    expect(screen.queryByRole('combobox', { name: 'Rows per page' })).not.toBeInTheDocument();
    expect(screen.getByText('Showing 1–10 of 25')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });
});
