import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FilePicker } from './file-picker';

describe('FilePicker', () => {
  it('keeps a named file field for the keyboard and hands over the files chosen', () => {
    const onFiles = vi.fn();
    render(<FilePicker label="Statement file" accept=".csv" onFiles={onFiles} />);
    const field = screen.getByLabelText('Statement file');
    expect(field).toHaveAttribute('type', 'file');
    expect(field).toHaveAttribute('accept', '.csv');
    expect(screen.getByText('No file chosen')).toBeInTheDocument();
    const file = new File(['a'], 'nov.csv', { type: 'text/csv' });
    fireEvent.change(field, { target: { files: [file] } });
    expect(onFiles).toHaveBeenCalledWith([file]);
  });

  it('shows the name it is given, and asks for files where several are taken', () => {
    render(<FilePicker label="GSTR-2B JSON files" accept=".json" multiple chosen="oct.json, nov.json" onFiles={vi.fn()} />);
    expect(screen.getByText('oct.json, nov.json')).toBeInTheDocument();
    expect(screen.getByText('Choose files')).toBeInTheDocument();
  });
});
