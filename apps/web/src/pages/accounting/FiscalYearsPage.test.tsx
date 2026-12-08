import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FiscalYearsPage } from './FiscalYearsPage';

const yearsResult = vi.fn();
const setStatusMutate = vi.fn();
const addMutate = vi.fn();
const closeMutate = vi.fn();
const reopenMutate = vi.fn();
const lockThroughMutate = vi.fn();
const closingResult = vi.fn();
let currentUser: { role: string; permissions: string[] } | null = null;
vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useFiscalYears: () => yearsResult(),
  useCreateFiscalYear: () => ({ mutate: addMutate, isPending: false }),
  useSetPeriodStatus: () => ({ mutate: setStatusMutate, isPending: false }),
  useGlAccounts: () => ({
    data: [
      { id: 'gl-3003', code: '3003', name: 'Reserves and Surplus', rootType: 'EQUITY', isGroup: false, isActive: true, isFrozen: false },
      { id: 'gl-3004', code: '3004', name: 'Retained Earnings', rootType: 'EQUITY', isGroup: false, isActive: true, isFrozen: false },
      { id: 'gl-1121', code: '1121', name: 'Bank', rootType: 'ASSET', isGroup: false, isActive: true, isFrozen: false },
    ],
  }),
}));
vi.mock('@/hooks/accounting/use-year-end', () => ({
  useYearClosing: (id: string | null) => closingResult(id),
  useCloseYear: () => ({ mutate: closeMutate, isPending: false }),
  useReopenYear: () => ({ mutate: reopenMutate, isPending: false }),
  useLockThrough: () => ({ mutate: lockThroughMutate, isPending: false }),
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
const ended = {
  id: 'fy0',
  label: '2025-26',
  startDate: '2025-04-01T00:00:00.000Z',
  endDate: '2026-03-31T00:00:00.000Z',
  isClosed: false,
  periods: [{ id: 'q12', periodNumber: 12, name: 'Mar 2026', startDate: '2026-03-01', endDate: '2026-03-31', status: 'LOCKED' }],
  closings: [],
};
const closed = {
  ...ended,
  id: 'fy-1',
  label: '2024-25',
  startDate: '2024-04-01T00:00:00.000Z',
  endDate: '2025-03-31T00:00:00.000Z',
  isClosed: true,
  periods: [{ id: 'r12', periodNumber: 12, name: 'Mar 2025', startDate: '2025-03-01', endDate: '2025-03-31', status: 'CLOSED' }],
  closings: [{ id: 'c1', sequence: 1, status: 'POSTED', netProfit: '8500.00', closedAt: '2025-04-10T00:00:00.000Z', reopenedAt: null, reopenReason: null, closingAccount: { code: '3004', name: 'Retained Earnings' } }],
};
const preview = {
  fiscalYear: { id: 'fy0', label: '2025-26', startDate: '2025-04-01', endDate: '2026-03-31', isClosed: false },
  ended: true,
  blockers: [],
  closingAccount: { id: 'gl-3004', code: '3004', name: 'Retained Earnings' },
  income: '12500.00',
  expense: '4000.00',
  netProfit: '8500.00',
  accounts: [
    { accountId: 'a1', code: '4102', name: 'Service Income', rootType: 'INCOME', amount: '12500.00' },
    { accountId: 'a2', code: '5202', name: 'Office Rent', rootType: 'EXPENSE', amount: '4000.00' },
  ],
  history: [],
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
    vi.clearAllMocks();
    yearsResult.mockReset();
    closingResult.mockReturnValue({ data: preview, isLoading: false });
    currentUser = { role: 'OWNER', permissions: [] };
  });

  it('lists periods with their status, locks an open one, reopens a locked one, and leaves a closed one alone', () => {
    yearsResult.mockReturnValue({ isLoading: false, isError: false, data: [year] });
    renderPage();
    expect(screen.getByText('Fiscal year 2026-27')).toBeInTheDocument();
    expect(screen.getByText('1 Apr 2026 – 31 Mar 2027')).toBeInTheDocument();
    const section = screen.getByTestId('year-fy1');
    expect(within(section).getAllByRole('button', { name: 'Lock' })).toHaveLength(1);
    fireEvent.click(within(section).getByRole('button', { name: 'Lock' }));
    expect(setStatusMutate).toHaveBeenCalledWith({ periodId: 'p1', status: 'LOCKED' }, expect.anything());
    fireEvent.click(within(section).getByRole('button', { name: 'Reopen' }));
    expect(setStatusMutate).toHaveBeenCalledWith({ periodId: 'p2', status: 'OPEN' }, expect.anything());
    // Two buttons for three periods: the closed one has none; a year still running cannot be closed.
    expect(within(section).getAllByRole('button', { name: /Lock|Reopen/ })).toHaveLength(2);
    expect(within(section).queryByRole('button', { name: /Close the year/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add next fiscal year' }));
    expect(addMutate).toHaveBeenCalledTimes(1);
  });

  it('closes an ended year into the chosen equity account, and reopens a closed one with a reason', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue("Auditor's rent accrual");
    yearsResult.mockReturnValue({ isLoading: false, isError: false, data: [closed, ended, year] });
    renderPage();
    expect(screen.getByTestId('year-fy-1')).toHaveTextContent('Profit of 8,500.00 to 3004 Retained Earnings, closed 10 Apr 2025');

    fireEvent.click(within(screen.getByTestId('year-fy0')).getByRole('button', { name: 'Close the year…' }));
    const panel = screen.getByTestId('year-closing');
    expect(closingResult).toHaveBeenCalledWith('fy0');
    expect(panel).toHaveTextContent('Income12,500.00');
    expect(panel).toHaveTextContent('Profit8,500.00');
    expect(panel).toHaveTextContent('5202 Office Rent');
    const account = within(panel).getByLabelText('Closing account');
    expect(account).toHaveValue('gl-3004');
    // Only equity accounts are offered.
    expect(within(account).getAllByRole('option').map((o) => o.textContent)).toEqual(['3003 Reserves and Surplus', '3004 Retained Earnings']);
    fireEvent.change(account, { target: { value: 'gl-3003' } });
    fireEvent.change(within(panel).getByLabelText('Closing remarks'), { target: { value: 'Audited' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Close fiscal year 2025-26' }));
    expect(closeMutate).not.toHaveBeenCalled();
    expect(await screen.findByText(/cannot be undone/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Close year' }));
    await waitFor(() => expect(closeMutate).toHaveBeenCalled());
    expect(closeMutate).toHaveBeenCalledWith({ id: 'fy0', closingAccountId: 'gl-3003', remarks: 'Audited' }, expect.anything());

    fireEvent.click(within(screen.getByTestId('year-fy-1')).getByRole('button', { name: 'Reopen the year' }));
    expect(reopenMutate).toHaveBeenCalledWith({ id: 'fy-1', reason: "Auditor's rent accrual" }, expect.anything());
  });

  it('will not close a year while something stops it, and locks periods up to a month', async () => {
    closingResult.mockReturnValue({ data: { ...preview, blockers: ['1 journal entry dated in the year waits for approval.'] }, isLoading: false });
    yearsResult.mockReturnValue({ isLoading: false, isError: false, data: [ended, year] });
    renderPage();
    fireEvent.click(within(screen.getByTestId('year-fy0')).getByRole('button', { name: 'Close the year…' }));
    expect(screen.getByTestId('closing-blockers')).toHaveTextContent('1 journal entry dated in the year waits for approval.');
    expect(screen.getByRole('button', { name: 'Close fiscal year 2025-26' })).toBeDisabled();

    const lock = screen.getByTestId('lock-through');
    // Only open periods can be chosen.
    expect(within(within(lock).getByLabelText('Lock through')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a month…', 'Apr 2026']);
    fireEvent.change(within(lock).getByLabelText('Lock through'), { target: { value: 'p1' } });
    fireEvent.click(within(lock).getByRole('button', { name: 'Lock periods' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Lock them' }));
    await waitFor(() => expect(lockThroughMutate).toHaveBeenCalled());
    expect(lockThroughMutate).toHaveBeenCalledWith({ periodId: 'p1' }, expect.anything());
  });

  it('is read-only for someone without accounting:close', () => {
    currentUser = { role: 'VIEWER', permissions: ['accounting:read'] };
    yearsResult.mockReturnValue({ isLoading: false, isError: false, data: [year] });
    renderPage();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
