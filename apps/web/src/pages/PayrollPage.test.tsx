import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '@/store/authStore';
import PayrollPage from './PayrollPage';

const generateMutate = vi.fn();

vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-payroll', () => ({
  useAddPayslipLine: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAddStructureLine: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useApprovePayrollRun: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreatePayrollRun: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateSalaryComponent: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useEmployeeStructure: () => ({ data: [] }),
  useGeneratePayroll: () => ({ mutateAsync: generateMutate, isPending: false }),
  usePayPayrollRun: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePayrollRun: () => ({
    data: {
      id: 'run-9', periodYear: 2027, periodMonth: 5, status: 'DRAFT',
      grossTotal: '7000.00', deductionsTotal: '600.00', netTotal: '6400.00', employeeCount: 1,
      payslips: [
        {
          id: 'ps-1', employeeId: 'e1', gross: '7000.00', deductions: '600.00', net: '6400.00',
          employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00001' },
          lines: [{ id: 'l1', name: 'Basic pay', type: 'EARNING', amount: '5000.00' }],
        },
      ],
    },
  }),
  usePayrollRuns: () => ({
    data: [{
      id: 'run-9', periodYear: 2027, periodMonth: 5, status: 'DRAFT',
      grossTotal: '7000.00', deductionsTotal: '600.00', netTotal: '6400.00', employeeCount: 1,
    }],
    isLoading: false,
  }),
  useReviewPayrollRun: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRemoveStructureLine: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSalaryComponents: () => ({ data: [{ id: 'c1', code: 'BASIC', name: 'Basic pay', type: 'EARNING', isStatutory: false, isActive: true }], isLoading: false }),
  useUpdateSalaryComponent: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/use-employees', () => ({ useEmployees: () => ({ data: [] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderPage = () =>
  render(
    <MemoryRouter>
      <PayrollPage />
    </MemoryRouter>,
  );

describe('PayrollPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      user: {
        id: 'u1', companyId: 'co-1', shopId: 's1', email: 'owner@x', name: 'Owner',
        role: 'OWNER', permissions: ['employee:write', 'accounting:approve', 'accounting:post'],
      },
    } as never);
  });

  it('lists the run and shows its payslip with the net pay', () => {
    renderPage();
    expect(screen.getByText('May 2027')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    // The run's net total and the payslip's net both say the same number.
    expect(screen.getAllByText('6,400').length).toBeGreaterThan(1);
  });

  it("offers the draft run's lifecycle: build, then send for review", () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.click(screen.getByRole('button', { name: 'Build payslips' }));
    expect(generateMutate).toHaveBeenCalledWith('run-9');
    expect(screen.getByRole('button', { name: 'Send for review' })).toBeInTheDocument();
  });

  it('keeps the salary component catalogue under its own tab', async () => {
    renderPage();
    await userEvent.setup().click(screen.getByRole('tab', { name: /components/i }));
    expect(screen.getByTestId('component-BASIC')).toBeInTheDocument();
  });
});
