import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReportsSavedFiltersBar } from './ReportsSavedFiltersBar';

const VIEWS = [{ id: 'v1', name: 'Main store', filterJson: {} }];

describe('ReportsSavedFiltersBar', () => {
  it('names a new view in a dialog instead of a browser prompt', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<ReportsSavedFiltersBar filters={VIEWS} onSelect={vi.fn()} onSave={onSave} onDelete={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }));
    const input = await screen.findByLabelText('View name');
    fireEvent.change(input, { target: { value: '  This month  ' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('This month'));
    await waitFor(() => expect(screen.queryByLabelText('View name')).not.toBeInTheDocument());
  });

  it('asks before deleting a saved view', async () => {
    const onDelete = vi.fn();
    render(<ReportsSavedFiltersBar filters={VIEWS} selectedId="v1" onSelect={vi.fn()} onSave={vi.fn()} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete view' }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith('v1'));
  });
});
