import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FiscalYearsPage } from './FiscalYearsPage';

const yearsResult = vi.fn();
const setStatusMutate = vi.fn();
const addMutate = vi.fn();
let currentUser: { role: string; permissions: string[] } | null = null;
vi.mock('@/hooks/accounting/use-accounting-status', () => ({
  useFiscalYears: () => yearsResult(),
  useCreateFiscalYear: () => ({ mutate: addMutate, isPending: false }),
  useSetPeriodStatus: () => ({ mutate: setStatusMutate, isPending: false }),
}));
vi.mock('@/store/authStore', () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: currentUser }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const year = {
  id: 'fy1',
  label: '2026-27',
  startDate: '2026-04-01T00:00:00.000Z',
  endDate: '2027-03-31T00:00:00.000Z',
  isClosed: false,
  periods: [
    { id: 'p1', periodNumber: 1, name: 'Apr 2026', startDate: '2026-04-01', endDate: '2026-04-30', status: 'OPEN' },
    { id: 'p2', periodNumber: 2, name: 'May 2026', startDate: '2026-05-01', endDate: '2026-05-31', status: 'LOCKED' },
    { id: 'p3', periodNumber: 3, name: 'Jun 2026', startDate: '2026-06-01', endDate: '2026-06-30', status: 'CLOSED' },
  ],
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/accounting/fiscal-years']}>
      <FiscalYearsPage />
    </MemoryRouter>,
  );
}

describe('FiscalYearsPage', () => {
  beforeEach(() => {
    yearsResult.mockReset();
    setStatusMutate.mockReset();
    addMutate.mockReset();
    currentUser = { role: 'OWNER', permissions: [] };
  });

  it('lists periods with their status, locks an open one, reopens a locked one, and leaves a closed one alone', () => {
    yearsResult.mockReturnValue({ isLoading: false, isError: false, data: [year] });
    renderPage();
    expect(screen.getByText('Fiscal year 2026-27')).toBeInTheDocument();
    expect(screen.getByText('1 Apr 2026 – 31 Mar 2027')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Lock' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    expect(setStatusMutate).toHaveBeenCalledWith({ periodId: 'p1', status: 'LOCKED' }, expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(setStatusMutate).toHaveBeenCalledWith({ periodId: 'p2', status: 'OPEN' }, expect.anything());
    // Two buttons for three periods: the closed one has none.
    expect(screen.getAllByRole('button', { name: /Lock|Reopen/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Add next fiscal year' }));
    expect(addMutate).toHaveBeenCalledTimes(1);
  });

  it('is read-only for someone without accounting:close', () => {
    currentUser = { role: 'VIEWER', permissions: ['accounting:read'] };
    yearsResult.mockReturnValue({ isLoading: false, isError: false, data: [year] });
    renderPage();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
