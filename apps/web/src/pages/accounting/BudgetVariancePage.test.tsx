import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { changeField, optionsOf } from '@/test/choose';
import type { BudgetVariance, VarianceQuery } from '@/hooks/accounting/use-budgets';
import { BudgetVariancePage } from './BudgetVariancePage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <BudgetVariancePage />
    </MemoryRouter>,
  );

const asked: VarianceQuery[] = [];
const download = vi.fn();
let report: BudgetVariance;
let failure: unknown = null;

const labels = ['Apr 2026', 'May 2026', 'Jun 2026', 'Jul 2026', 'Aug 2026', 'Sep 2026', 'Oct 2026', 'Nov 2026', 'Dec 2026', 'Jan 2027', 'Feb 2027', 'Mar 2027'];
const months = labels.map((label, i) => ({ start: `${i < 9 ? 2026 : 2027}-${String(((3 + i) % 12) + 1).padStart(2, '0')}-01`, label }));
const monthly = (actualNov: string) => labels.map((_, i) => ({ budget: '1000.00', actual: i === 7 ? actualNov : '0.00' }));

vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useFiscalYears: () => ({ data: [{ id: 'fy-1', label: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31', isClosed: false, periods: [] }] }),
}));
vi.mock('@/hooks/accounting/use-budgets', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/hooks/accounting/use-budgets')>();
  return {
    ...real,
    useBudgetVariance: (query: VarianceQuery) => {
      asked.push(query);
      if (failure) return { data: undefined, isLoading: false, isError: true, error: failure };
      return { data: report, isLoading: false, isError: false, error: null };
    },
    useCostCenters: () => ({ data: [{ id: 'cc-1', code: 'S1', name: 'MG Road', parentId: 'cc-main', isGroup: false, shopId: 's-1', isActive: true }] }),
    downloadBudgetVarianceCsv: (...args: unknown[]) => download(...args),
  };
});
vi.mock('@/hooks/accounting/use-dimensions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-dimensions')>()),
  useDocumentDimensions: () => ({
    data: [
      {
        id: 'dim-p',
        name: 'Project',
        requiredOnPnl: false,
        isActive: true,
        sortOrder: 1,
        values: [
          { id: 'v-p1', dimensionId: 'dim-p', code: 'P-1', name: 'Fit-out', isActive: true },
          { id: 'v-p2', dimensionId: 'dim-p', code: 'P-2', name: 'Launch', isActive: false },
        ],
      },
    ],
  }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('BudgetVariancePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    asked.length = 0;
    failure = null;
    report = {
      fiscalYear: { id: 'fy-1', label: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31' },
      through: { month: '2026-11', label: 'Nov 2026' },
      months,
      budgets: [
        {
          id: 'b-1',
          costCenter: { id: 'cc-1', code: 'S1', name: 'MG Road', isGroup: false },
          dimensionValue: null,
          monthlyDistribution: null,
          annualAction: 'STOP',
          monthlyAction: 'WARN',
          lines: [
            { account: { id: 'a-rent', code: '5202', name: 'Office Rent' }, annual: '12000.00', budgetToDate: '8000.00', actualToDate: '8300.00', variance: '-300.00', usedPercent: '103.8', actualYear: '8300.00', monthly: monthly('8300.00') },
            { account: { id: 'a-phone', code: '5204', name: 'Telephone and Internet' }, annual: '12000.00', budgetToDate: '8000.00', actualToDate: '2000.00', variance: '6000.00', usedPercent: '25.0', actualYear: '2000.00', monthly: monthly('2000.00') },
          ],
          totals: { annual: '24000.00', budgetToDate: '16000.00', actualToDate: '10300.00', variance: '5700.00', actualYear: '10300.00' },
        },
      ],
    };
  });

  it('sets budget against actual to the month end, flags what is over, and opens an account’s months', () => {
    render();
    const table = screen.getByTestId('variance-b-1');
    expect(table).toHaveTextContent('Budget to Nov 2026Actual to Nov 2026');
    const rent = screen.getByTestId('variance-line-5202');
    expect(rent).toHaveTextContent('5202 Office Rent(over budget)12,000.008,000.008,300.00-300.00103.8%8,300.00');
    expect(rent.className).toContain('text-destructive');
    expect(screen.getByTestId('variance-line-5204').className).not.toContain('text-destructive');
    expect(table).toHaveTextContent('Total24,000.0016,000.0010,300.005,700.00');

    fireEvent.click(rent);
    expect(screen.getByTestId('variance-months-5202')).toHaveTextContent('Nov 2026');
    expect(screen.getByTestId('variance-months-5202')).toHaveTextContent('Actual0.00');
  });

  it('narrows to a cost center and a month, and downloads what is shown as CSV', () => {
    render();
    changeField(screen.getByLabelText('Cost center'), { target: { value: 'cc-1' } });
    changeField(screen.getByLabelText('To the end of'), { target: { value: '2026-09' } });
    expect(asked.at(-1)).toEqual({ fiscalYearId: undefined, costCenterId: 'cc-1', dimensionValueId: undefined, through: '2026-09' });
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(download).toHaveBeenCalledWith({ fiscalYearId: 'fy-1', costCenterId: 'cc-1', dimensionValueId: undefined, through: '2026-11' }, 'budget-variance-2026-27-to-2026-11.csv');
  });

  it('narrows to the budgets for one dimension value (one not in use too), and names a budget’s value', () => {
    report = { ...report, budgets: [{ ...report.budgets[0], dimensionValue: { id: 'v-p2', code: 'P-2', name: 'Launch', dimension: 'Project' } }] };
    render();
    expect(screen.getByRole('heading', { name: 'S1 MG Road, only Project P-2 Launch' })).toBeInTheDocument();
    const picker = screen.getByLabelText('Dimension value');
    expect(optionsOf(picker)).toContain('Project P-2 · Launch (not in use)');
    changeField(picker, { target: { value: 'v-p2' } });
    expect(asked.at(-1)).toEqual(expect.objectContaining({ dimensionValueId: 'v-p2' }));
  });

  it('says when the year has no active budget', () => {
    report = { ...report, budgets: [] };
    render();
    expect(screen.getByText(/No active budget for 2026-27/)).toBeInTheDocument();
  });

  it('points to books setup, not an error, before the books are set up', () => {
    failure = { response: { status: 409, data: { error: { message: 'Set up the books first' } } } };
    render();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('books-not-set-up')).toHaveTextContent('The books are not set up yet');
    expect(screen.getByRole('link', { name: 'Set up the books' })).toHaveAttribute('href', '/accounting/setup');
  });

  it('shows any other failure as an error', () => {
    failure = { response: { status: 500, data: { error: { message: 'Something broke' } } } };
    render();
    expect(screen.getByRole('alert')).toHaveTextContent('Something broke');
  });

  it('opens an account’s months from a cell of its row', () => {
    render();
    expect(screen.queryByTestId('variance-months-5202')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('variance-line-5202')).getByText('103.8%'));
    expect(screen.getByTestId('variance-months-5202')).toBeInTheDocument();
  });
});
