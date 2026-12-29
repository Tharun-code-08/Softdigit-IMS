import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';
import { DataTable } from './DataTable';
import { Dialog } from './Dialog';
import { ToastProvider, useToast } from './Toast';
import { useCursorPages } from './useCursorPages';

function DialogHarness({ busy = false }: { busy?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <Dialog title="Edit thing" onClose={() => setOpen(false)} busy={busy}>
          <button type="button">First</button>
          <button type="button">Last</button>
        </Dialog>
      )}
    </>
  );
}

describe('Dialog', () => {
  it('moves focus in, keeps Tab inside, closes on Escape and gives focus back', () => {
    render(<DialogHarness />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Edit thing' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const first = screen.getByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });
    expect(document.activeElement).toBe(first);
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('stays open on Escape while busy', () => {
    render(<DialogHarness busy />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('ConfirmDialog', () => {
  it('needs the typed code and a reason, then confirms once with the trimmed reason', () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog title="Suspend Acme?" confirmLabel="Suspend" tone="danger" requireText="ACME" reason={{ required: true }} onConfirm={onConfirm} onCancel={() => {}}>
        Users can no longer sign in.
      </ConfirmDialog>,
    );
    const confirm = screen.getByRole('button', { name: 'Suspend' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Type ACME to confirm/), { target: { value: 'acme' } });
    fireEvent.change(screen.getByRole('textbox', { name: /Reason/ }), { target: { value: '  Unpaid for 60 days ' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Type ACME to confirm/), { target: { value: 'ACME' } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith('Unpaid for 60 days');
  });

  it('shows an error and keeps the dialog open', () => {
    render(<ConfirmDialog title="Revoke?" confirmLabel="Revoke" error="That top-up was already revoked." onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByRole('alert')).toHaveTextContent('already revoked');
    expect(screen.getByRole('dialog', { name: 'Revoke?' })).toBeInTheDocument();
  });
});

describe('DataTable', () => {
  const columns = [{ key: 'name', header: 'Name', cell: (row: { id: string; name: string }) => row.name }];
  it('shows loading, empty and rows, with a caption for screen readers', () => {
    const { rerender } = render(<DataTable caption="People" columns={columns} rows={undefined} rowKey={(r) => r.id} loading empty="Nobody yet." />);
    expect(screen.getByRole('table', { name: 'People' })).toBeInTheDocument();
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    rerender(<DataTable caption="People" columns={columns} rows={[]} rowKey={(r) => r.id} empty="Nobody yet." />);
    expect(screen.getByText('Nobody yet.')).toBeInTheDocument();
    rerender(<DataTable caption="People" columns={columns} rows={[{ id: '1', name: 'Asha' }]} rowKey={(r) => r.id} empty="Nobody yet." />);
    expect(screen.getByRole('cell', { name: 'Asha' })).toBeInTheDocument();
  });

  it('shows the error with a retry instead of the table', () => {
    const retry = vi.fn();
    render(<DataTable caption="People" columns={columns} rows={undefined} rowKey={(r) => r.id} error={new Error('x')} onRetry={retry} empty="" />);
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });
});

describe('useCursorPages', () => {
  it('goes forward and back through cursors and resets', () => {
    const { result } = renderHook(() => useCursorPages());
    expect(result.current.cursor).toBeUndefined();
    act(() => result.current.next('c2'));
    act(() => result.current.next('c3'));
    expect(result.current).toMatchObject({ cursor: 'c3', page: 3, hasPrevious: true });
    act(() => result.current.previous());
    expect(result.current.cursor).toBe('c2');
    act(() => result.current.next(null));
    expect(result.current.cursor).toBe('c2');
    act(() => result.current.reset());
    expect(result.current).toMatchObject({ cursor: undefined, page: 1, hasPrevious: false });
  });
});

describe('Toast', () => {
  it('announces a message and removes it after a few seconds', () => {
    vi.useFakeTimers();
    function Fire() {
      const toast = useToast();
      return (
        <button type="button" onClick={() => toast.show('Top-up added')}>
          Go
        </button>
      );
    }
    render(
      <ToastProvider>
        <Fire />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(screen.getByRole('status')).toHaveTextContent('Top-up added');
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.getByRole('status')).not.toHaveTextContent('Top-up added');
    vi.useRealTimers();
  });
});

describe('DataTable rows that open a record', () => {
  type Person = { id: string; name: string };
  const people: Person[] = [{ id: '1', name: 'Asha' }, { id: '2', name: 'Ravi' }];
  const columns = [
    { key: 'name', header: 'Name', cell: (row: Person) => <a href={`#${row.id}`}>{row.name}</a> },
    { key: 'note', header: 'Note', cell: (row: Person) => `Note on ${row.name}` },
    { key: 'edit', header: 'Edit', cell: (row: Person) => <button type="button">Edit {row.name}</button> },
  ];
  const table = (onOpen?: (row: Person) => void) => (
    <DataTable
      caption="People"
      columns={columns}
      rows={people}
      rowKey={(r) => r.id}
      empty="Nobody yet."
      onOpen={onOpen}
      card={(r) => (
        <>
          <a href={`#${r.id}`}>{r.name}</a> <span>Card of {r.name}</span>
        </>
      )}
    />
  );
  afterEach(() => vi.unstubAllGlobals());

  it('opens the clicked row from a plain cell, and leaves links and buttons to their own job', () => {
    const onOpen = vi.fn();
    render(table(onOpen));
    fireEvent.click(screen.getByRole('link', { name: 'Ravi' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Ravi' }));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Note on Ravi'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(people[1]);
  });

  it('does the same for the phone card', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    const onOpen = vi.fn();
    render(table(onOpen));
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Ravi' }));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Card of Ravi'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(people[1]);
  });

  it('leaves the rows out of the tab order when there is nothing to open', () => {
    render(table());
    for (const row of screen.getAllByRole('row')) expect(row).not.toHaveAttribute('tabindex');
  });
});
