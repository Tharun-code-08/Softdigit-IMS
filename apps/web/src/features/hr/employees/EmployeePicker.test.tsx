import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { EmployeeRef } from '@/hooks/use-employees';
import { EmployeePicker } from './EmployeePicker';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));

const everyone = [
  { id: 'a', name: 'Asha Rao', employeeCode: 'EMP-1', isActive: true },
  { id: 'k1', name: 'Kumar', employeeCode: 'EMP-2', isActive: true },
  { id: 'k2', name: 'Kumar', employeeCode: 'EMP-3', isActive: false },
];
const onChange = vi.fn();

function Harness({ initial = null, ...props }: { initial?: EmployeeRef | null } & Partial<React.ComponentProps<typeof EmployeePicker>>) {
  const [value, setValue] = useState<EmployeeRef | null>(initial);
  return (
    <>
      <label htmlFor="who">Employee</label>
      <EmployeePicker id="who" value={value} onChange={(next) => { setValue(next); onChange(next); }} {...props} />
    </>
  );
}

function renderPicker(props: React.ComponentProps<typeof Harness> = {}) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness {...props} />
    </QueryClientProvider>,
  );
  return screen.getByRole('combobox', { name: 'Employee' });
}

describe('EmployeePicker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockImplementation(async (_url: string, { params }: { params: { search?: string } }) => {
      const found = everyone.filter((e) => !params.search || `${e.name} ${e.employeeCode}`.toLowerCase().includes(params.search.toLowerCase()));
      return { data: { data: found, meta: { hasMore: !params.search } } };
    });
  });

  it('searches on the server and picks with the keyboard', async () => {
    const box = renderPicker({ state: 'all' });
    fireEvent.change(box, { target: { value: 'kumar' } });
    await screen.findByRole('option', { name: /^Kumar · EMP-3.*Archived$/ });
    expect(api.get).toHaveBeenLastCalledWith('/employees', { params: { search: 'kumar', state: undefined, take: 20 } });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith({ id: 'k2', name: 'Kumar', employeeCode: 'EMP-3' });
    expect(box).toHaveValue('Kumar · EMP-3');
  });

  it('never picks from the matches of an earlier search', async () => {
    const box = renderPicker();
    fireEvent.click(box);
    await screen.findByRole('option', { name: 'Asha Rao · EMP-1' });
    fireEvent.change(box, { target: { value: 'kumar' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it('says there are more to find, leaves out the person themselves, and picks nothing by accident', async () => {
    const box = renderPicker({ excludeId: 'a', noneLabel: 'No manager', initial: { id: 'z', name: 'Zubin', employeeCode: 'EMP-900' } });
    // Not in the loaded list, and still shown.
    expect(box).toHaveValue('Zubin · EMP-900');
    fireEvent.click(box);
    expect(await screen.findByText(/Type to narrow the list/)).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Asha Rao/ })).not.toBeInTheDocument();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('option', { name: 'No manager' }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('says when the search failed', async () => {
    api.get.mockRejectedValue(new Error('Search is down'));
    const box = renderPicker();
    await act(async () => { fireEvent.click(box); });
    await waitFor(() => expect(screen.getByText('Search is down')).toBeInTheDocument());
  });
});
