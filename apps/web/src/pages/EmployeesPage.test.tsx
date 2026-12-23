import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { EmployeesPage } from './EmployeesPage';

const createMutate = vi.fn();
const updateMutate = vi.fn();
const loadEmployee = vi.fn();

vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-employees', () => ({
  loadEmployee: (id: string) => loadEmployee(id),
  useEmployees: () => ({
    isLoading: false,
    data: [
      {
        id: 'e1', employeeCode: 'EMP-00001', name: 'Asha Rao', status: 'ACTIVE', isActive: true,
        designation: 'Store supervisor', department: { id: 'd1', name: 'Operations' },
        employmentType: 'FULL_TIME', joiningDate: '2026-01-05', basicSalary: '35000', payType: 'MONTHLY',
      },
      {
        id: 'e2', employeeCode: 'EMP-00002', name: 'Vikram Pillai', status: 'ON_NOTICE', isActive: true,
        department: null, employmentType: 'CONTRACT', joiningDate: '2026-03-01',
      },
    ],
    fetchNextPage: async () => undefined,
    hasNextPage: false,
    isFetchingNextPage: false,
  }),
  useEmployee: (id: string, enabled?: boolean) => ({
    data:
      enabled && id === 'e1'
        ? {
            id: 'e1', employeeCode: 'EMP-00001', name: 'Asha Rao', status: 'ACTIVE', isActive: true,
            designation: 'Store supervisor', joiningDate: '2026-01-05',
            department: { id: 'd1', name: 'Operations' }, shop: { id: 's1', shopName: 'HQ' },
            employmentType: 'FULL_TIME', payType: 'MONTHLY', reportsTo: null, user: null,
            email: 'asha@shop.test', phone: '+911234567890',
            bankAccountNumber: '1234567890', bankIfsc: 'HDFC0000123', upiId: null,
            notes: 'Prefers evening shifts.',
          }
        : undefined,
  }),
  useEmployeeDepartments: () => ({ data: [{ id: 'd1', name: 'Operations', isActive: true }] }),
  useCreateEmployee: () => ({ mutateAsync: createMutate, isPending: false }),
  useUpdateEmployee: () => ({ mutateAsync: updateMutate, isPending: false }),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's1', shopName: 'HQ' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderPage = () =>
  render(
    <MemoryRouter>
      <EmployeesPage />
    </MemoryRouter>,
  );

describe('EmployeesPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists the staff with department, joining date and status', () => {
    renderPage();
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByText('EMP-00002')).toBeInTheDocument();
    expect(screen.getAllByText('Operations').length).toBeGreaterThan(0);
    // The badge on the row, beside its KPI tile: both say the person is on notice.
    expect(screen.getAllByText('On notice').length).toBeGreaterThan(1);
  });

  it('shows the details sheet with pay basics and the masked bank number', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'View Asha Rao' }));
    const detail = within(screen.getByTestId('employee-detail'));
    expect(detail.getByText('Store supervisor')).toBeInTheDocument();
    // The last four of the account number, behind a masked middle. The leaves only:
    // function matchers also match every ancestor, which would give multiple results.
    const bank = detail.getAllByText(
      (_content, el) => (el?.children.length ?? 0) === 0 && (el?.textContent ?? '').endsWith('7890'),
    );
    expect(bank.length).toBeGreaterThan(0);
    expect(detail.getByText('Prefers evening shifts.')).toBeInTheDocument();
    expect(detail.getByText('None')).toBeInTheDocument();
  });

  it('opens the add form from the list and sends the pay basics as a number', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /add employee/i }));
    fireEvent.change(screen.getByPlaceholderText('Asha Rao'), { target: { value: 'Meera Nair' } });
    // The header button and the sheet's submit button match the same name; submit is the later one.
    const buttons = screen.getAllByRole('button', { name: /add employee/i });
    fireEvent.click(buttons[buttons.length - 1]);
    expect(createMutate).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Meera Nair', employmentType: 'FULL_TIME', status: 'ACTIVE', basicSalary: null }),
    );
  });

  const fullRecord = {
    id: 'e1', employeeCode: 'EMP-00001', name: 'Asha Rao', status: 'ACTIVE', isActive: true, designation: 'Store supervisor',
    dateOfBirth: '1995-04-02T00:00:00.000Z', joiningDate: '2026-01-05T00:00:00.000Z', department: { id: 'd1', name: 'Operations' },
    employmentType: 'FULL_TIME', payType: 'HOURLY', basicSalary: '120', bankAccountNumber: '1234567890', bankIfsc: 'HDFC0000123',
    reportsTo: { id: 'm1', name: 'Meera Nair', employeeCode: 'EMP-00090' }, notes: 'Prefers evening shifts.',
  };

  it('an edit from the list sends only what was changed, so nothing the list lacks is wiped', async () => {
    loadEmployee.mockResolvedValue(fullRecord);
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Asha Rao' }));
    fireEvent.change(await screen.findByPlaceholderText('Store supervisor'), { target: { value: 'Store manager' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(loadEmployee).toHaveBeenCalledWith('e1');
    expect(updateMutate).toHaveBeenCalledWith({ id: 'e1', payload: { designation: 'Store manager', reportsToId: 'm1' } });
  });

  it('opens no form when the full record does not load', async () => {
    loadEmployee.mockRejectedValue(new Error('offline'));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Asha Rao' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit Asha Rao' })).toBeEnabled());
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  });

  it('a record that loads late does not replace the form opened after it', async () => {
    let finish = (_record: unknown) => {};
    loadEmployee.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Asha Rao' }));
    fireEvent.click(screen.getByRole('button', { name: /add employee/i }));
    finish(fullRecord);
    await Promise.resolve();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  });
});
