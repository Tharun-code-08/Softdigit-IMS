import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { changeField, optionsOf } from '@/test/choose';
import type { Budget, BudgetDetail, MonthlyDistribution } from '@/hooks/accounting/use-budgets';
import type { Dimension } from '@/hooks/accounting/use-dimensions';
import { BudgetsPage } from './BudgetsPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <BudgetsPage />
    </MemoryRouter>,
  );

const mutates = { save: vi.fn(), activate: vi.fn(), cancel: vi.fn(), remove: vi.fn(), saveDistribution: vi.fn(), removeDistribution: vi.fn() };
const perms = { close: true };
const yearsAsked: (string | undefined)[] = [];
let budgets: Budget[] = [];
let distributions: MonthlyDistribution[] = [];
let detail: BudgetDetail | undefined;
let dimensions: Dimension[] = [];
const PROJECT: Dimension = {
  id: 'dim-p',
  name: 'Project',
  requiredOnPnl: false,
  isActive: true,
  sortOrder: 1,
  values: [
    { id: 'v-p1', dimensionId: 'dim-p', code: 'P-1', name: 'Fit-out', isActive: true },
    { id: 'v-p2', dimensionId: 'dim-p', code: 'P-2', name: 'Launch', isActive: false },
  ],
};

const years = [
  { id: 'fy-1', label: '2026-27', startDate: '2026-04-01T00:00:00.000Z', endDate: '2099-03-31T00:00:00.000Z', isClosed: false, periods: [] },
  { id: 'fy-0', label: '2025-26', startDate: '2025-04-01T00:00:00.000Z', endDate: '2026-03-31T00:00:00.000Z', isClosed: true, periods: [] },
];

vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useFiscalYears: () => ({ data: years }),
  useGlAccounts: () => ({
    data: [
      { id: 'a-rent', code: '5202', name: 'Office Rent', parentId: 'g', rootType: 'EXPENSE', accountType: null, isGroup: false, isFrozen: false, isActive: true, templateKey: 'office_rent' },
      { id: 'a-phone', code: '5204', name: 'Telephone and Internet', parentId: 'g', rootType: 'EXPENSE', accountType: null, isGroup: false, isFrozen: false, isActive: true, templateKey: 'telephone' },
      { id: 'a-cash', code: '1131', name: 'Cash', parentId: 'g', rootType: 'ASSET', accountType: 'CASH', isGroup: false, isFrozen: false, isActive: true, templateKey: 'cash' },
      { id: 'g', code: '5200', name: 'Indirect Expenses', parentId: null, rootType: 'EXPENSE', accountType: null, isGroup: true, isFrozen: false, isActive: true, templateKey: null },
    ],
  }),
}));
vi.mock('@/hooks/accounting/use-budgets', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/hooks/accounting/use-budgets')>();
  return {
    ...real,
    useBudgets: (fiscalYearId?: string) => {
      yearsAsked.push(fiscalYearId);
      return { data: budgets, isLoading: false, isError: false };
    },
    useBudget: (id: string | null) => ({ data: id ? detail : undefined, isLoading: false }),
    useSaveBudget: () => ({ mutate: mutates.save, isPending: false }),
    useActivateBudget: () => ({ mutate: mutates.activate, isPending: false }),
    useCancelBudget: () => ({ mutate: mutates.cancel, isPending: false }),
    useDeleteBudget: () => ({ mutate: mutates.remove, isPending: false }),
    useMonthlyDistributions: () => ({ data: distributions }),
    useSaveDistribution: () => ({ mutate: mutates.saveDistribution, isPending: false }),
    useDeleteDistribution: () => ({ mutate: mutates.removeDistribution, isPending: false }),
    useCostCenters: () => ({
      data: [
        { id: 'cc-main', code: 'MAIN', name: 'Acme', parentId: null, isGroup: true, shopId: null, isActive: true },
        { id: 'cc-1', code: 'S1', name: 'MG Road', parentId: 'cc-main', isGroup: false, shopId: 's-1', isActive: true },
      ],
    }),
  };
});
vi.mock('@/hooks/accounting/use-dimensions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-dimensions')>()),
  useDocumentDimensions: () => ({ data: dimensions }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: (_user: unknown, permission: string) => (permission === 'accounting:close' ? perms.close : true) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const budget = (over: Partial<Budget>): Budget => ({
  id: 'b-1',
  status: 'ACTIVE',
  fiscalYear: { id: 'fy-1', label: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31', isClosed: false },
  costCenter: { id: 'cc-1', code: 'S1', name: 'MG Road', isGroup: false },
  dimensionValue: null,
  monthlyDistribution: null,
  annualAction: 'STOP',
  monthlyAction: 'WARN',
  remarks: null,
  total: '132000.00',
  accountCount: 2,
  activatedAt: '2026-11-01T00:00:00.000Z',
  cancelledAt: null,
  cancelReason: null,
  ...over,
});

describe('BudgetsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    yearsAsked.length = 0;
    perms.close = true;
    budgets = [budget({}), budget({ id: 'b-2', status: 'DRAFT', costCenter: { id: 'cc-main', code: 'MAIN', name: 'Acme', isGroup: true }, monthlyDistribution: { id: 'd-1', name: 'Festive' }, total: '5000.00', accountCount: 1 })];
    distributions = [{ id: 'd-1', name: 'Festive', description: null, budgets: 1, months: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, percent: i === 9 ? '30.0000' : i === 10 ? '15.0000' : '5.5000' })) }];
    detail = undefined;
    dimensions = [];
  });

  it('lists the year’s budgets with their spread, actions and status, and offers what each status allows', () => {
    render();
    expect(yearsAsked.at(-1)).toBe('fy-1');
    const table = screen.getByTestId('budgets-table');
    const [active, draft] = within(table).getAllByRole('row').slice(1);
    expect(active).toHaveTextContent('S1 MG Road21,32,000.00EvenlyStop the postingWarn, and postActive');
    expect(within(active).getByRole('button', { name: /^Revise/ })).toBeInTheDocument();
    expect(within(active).queryByRole('button', { name: /^Activate/ })).not.toBeInTheDocument();
    expect(draft).toHaveTextContent('MAIN Acme15,000.00Festive');
    fireEvent.click(within(draft).getByRole('button', { name: /^Activate/ }));
    expect(mutates.activate).toHaveBeenCalledWith('b-2', expect.anything());

    // Cancelling asks why, inline.
    fireEvent.click(within(active).getByRole('button', { name: /^Cancel/ }));
    const cancel = within(active).getByRole('button', { name: 'Cancel budget' });
    expect(cancel).toBeDisabled();
    changeField(within(active).getByLabelText('Why cancel'), { target: { value: 'Plan changed' } });
    fireEvent.click(cancel);
    expect(mutates.cancel).toHaveBeenCalledWith({ id: 'b-1', reason: 'Plan changed' }, expect.anything());

    changeField(screen.getByLabelText('Fiscal year'), { target: { value: 'fy-0' } });
    expect(yearsAsked.at(-1)).toBe('fy-0');
  });

  it('adds a draft budget of expense accounts, refusing an account chosen twice', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'New budget' }));
    const editor = screen.getByTestId('budget-editor');
    const add = within(editor).getByRole('button', { name: 'Add draft' });
    expect(add).toBeDisabled();
    // Only expense accounts that can be posted to are offered.
    const options = optionsOf(within(editor).getByLabelText('Line 1 account'));
    expect(options).toEqual(['Choose…', '5202 Office Rent', '5204 Telephone and Internet']);
    // No dimensions set up: no value to choose.
    expect(within(editor).queryByLabelText('Only lines with')).not.toBeInTheDocument();

    changeField(within(editor).getByLabelText('Budget cost center'), { target: { value: 'cc-1' } });
    changeField(within(editor).getByLabelText('Line 1 account'), { target: { value: 'a-rent' } });
    changeField(within(editor).getByLabelText('Line 1 amount'), { target: { value: '120000' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Add account' }));
    changeField(within(editor).getByLabelText('Line 2 account'), { target: { value: 'a-rent' } });
    changeField(within(editor).getByLabelText('Line 2 amount'), { target: { value: '12000' } });
    expect(within(editor).getByText(/chosen twice/)).toBeInTheDocument();
    expect(add).toBeDisabled();
    changeField(within(editor).getByLabelText('Line 2 account'), { target: { value: 'a-phone' } });
    expect(within(editor).getByTestId('budget-total')).toHaveTextContent('Total for the year: 1,32,000.00');
    changeField(within(editor).getByLabelText('Over the month'), { target: { value: 'IGNORE' } });
    fireEvent.click(add);
    expect(mutates.save).toHaveBeenCalledWith(
      {
        id: undefined,
        input: {
          fiscalYearId: 'fy-1',
          costCenterId: 'cc-1',
          dimensionValueId: null,
          monthlyDistributionId: null,
          annualAction: 'STOP',
          monthlyAction: 'IGNORE',
          remarks: undefined,
          accounts: [
            { accountId: 'a-rent', amount: 120000 },
            { accountId: 'a-phone', amount: 12000 },
          ],
        },
      },
      expect.anything(),
    );
  });

  it('revises an active budget without moving its year or cost center, and shows its months', () => {
    detail = {
      ...budget({}),
      months: ['Apr 2026', 'May 2026', 'Jun 2026', 'Jul 2026', 'Aug 2026', 'Sep 2026', 'Oct 2026', 'Nov 2026', 'Dec 2026', 'Jan 2027', 'Feb 2027', 'Mar 2027'].map((label, i) => ({ start: `2026-${String(4 + i).padStart(2, '0')}-01`, label })),
      accounts: [{ accountId: 'a-rent', account: { id: 'a-rent', code: '5202', name: 'Office Rent' }, amount: '120000.00', monthly: Array.from({ length: 12 }, () => '10000.00') }],
    };
    render();
    const row = within(screen.getByTestId('budgets-table')).getAllByRole('row')[1];
    fireEvent.click(within(row).getByRole('button', { name: 'Months' }));
    expect(screen.getByTestId('budget-months')).toHaveTextContent('5202 Office Rent10,000.00');
    fireEvent.click(within(row).getByRole('button', { name: /^Revise/ }));
    const editor = screen.getByTestId('budget-editor');
    expect(within(editor).getByLabelText('Budget fiscal year')).toBeDisabled();
    expect(within(editor).getByLabelText('Budget cost center')).toBeDisabled();
    changeField(within(editor).getByLabelText('Line 1 amount'), { target: { value: '150000' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Save budget' }));
    expect(mutates.save).toHaveBeenCalledWith(expect.objectContaining({ id: 'b-1', input: expect.objectContaining({ accounts: [{ accountId: 'a-rent', amount: 150000 }] }) }), expect.anything());
  });

  it('narrows a budget to one dimension value in use, and keeps an active budget’s value', () => {
    dimensions = [PROJECT];
    const { unmount } = render();
    fireEvent.click(screen.getByRole('button', { name: 'New budget' }));
    const editor = screen.getByTestId('budget-editor');
    const picker = within(editor).getByLabelText('Only lines with');
    // P-2 is not in use, so it is not offered for a new budget.
    expect(optionsOf(picker)).toEqual(['Any value (whole cost center)', 'Project P-1 · Fit-out']);
    changeField(within(editor).getByLabelText('Budget cost center'), { target: { value: 'cc-1' } });
    changeField(picker, { target: { value: 'v-p1' } });
    changeField(within(editor).getByLabelText('Line 1 account'), { target: { value: 'a-rent' } });
    changeField(within(editor).getByLabelText('Line 1 amount'), { target: { value: '50000' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Add draft' }));
    expect(mutates.save).toHaveBeenCalledWith({ id: undefined, input: expect.objectContaining({ costCenterId: 'cc-1', dimensionValueId: 'v-p1' }) }, expect.anything());
    unmount();

    // An active budget for P-2 (since stopped) lists it, and keeps it.
    const forP2 = { dimensionValue: { id: 'v-p2', code: 'P-2', name: 'Launch', dimension: 'Project' } };
    budgets = [budget(forP2)];
    detail = { ...budget(forP2), months: [], accounts: [{ accountId: 'a-rent', account: { id: 'a-rent', code: '5202', name: 'Office Rent' }, amount: '120000.00', monthly: [] }] };
    render();
    const row = within(screen.getByTestId('budgets-table')).getAllByRole('row')[1];
    expect(row).toHaveTextContent('S1 MG RoadOnly Project P-2 Launch');
    fireEvent.click(within(row).getByRole('button', { name: /^Revise/ }));
    const revise = within(screen.getByTestId('budget-editor')).getByLabelText('Only lines with');
    expect(revise).toBeDisabled();
    expect(revise).toHaveAttribute('data-value', 'v-p2');
    expect(revise).toHaveTextContent('Project P-2 · Launch (not in use)');
    fireEvent.click(within(screen.getByTestId('budget-editor')).getByRole('button', { name: 'Save budget' }));
    expect(mutates.save).toHaveBeenCalledWith(expect.objectContaining({ id: 'b-1', input: expect.objectContaining({ dimensionValueId: 'v-p2' }) }), expect.anything());
  });

  it('edits a monthly distribution that must add up to 100%, and hides changes without the permission', () => {
    const { unmount } = render();
    expect(screen.getByTestId('distributions-table')).toHaveTextContent('Festive5.50%');
    fireEvent.click(screen.getByRole('button', { name: 'New distribution' }));
    const editor = screen.getByTestId('distribution-editor');
    changeField(within(editor).getByLabelText('Distribution name'), { target: { value: 'Year end' } });
    expect(within(editor).getByTestId('distribution-total')).toHaveTextContent('Shares add up to 100%');
    changeField(within(editor).getByLabelText('Mar share'), { target: { value: '20' } });
    expect(within(editor).getByTestId('distribution-total')).toHaveTextContent('must add up to 100%');
    const save = within(editor).getByRole('button', { name: 'Save distribution' });
    expect(save).toBeDisabled();
    fireEvent.click(within(editor).getByRole('button', { name: 'Spread evenly' }));
    fireEvent.click(save);
    expect(mutates.saveDistribution).toHaveBeenCalledWith({ id: undefined, input: expect.objectContaining({ name: 'Year end', months: expect.arrayContaining([{ month: 12, percent: 8.3337 }]) }) }, expect.anything());
    unmount();

    perms.close = false;
    render();
    expect(screen.queryByRole('button', { name: 'New budget' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New distribution' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Activate/ })).not.toBeInTheDocument();
  });

  it('shows a budget’s months when its row is clicked', () => {
    detail = { ...budget({}), months: [{ start: '2026-04-01', label: 'Apr 2026' }], accounts: [{ accountId: 'a-rent', account: { id: 'a-rent', code: '5202', name: 'Office Rent' }, amount: '120000.00', monthly: ['10000.00'] }] };
    render();
    expect(screen.queryByTestId('budget-months')).not.toBeInTheDocument();
    // The blank space beside the row's buttons is theirs, so a near miss does nothing.
    fireEvent.click(within(screen.getByTestId('budgets-table')).getByText('Evenly').closest('tr')!.lastElementChild!);
    expect(screen.queryByTestId('budget-months')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('budgets-table')).getByText('Evenly'));
    expect(screen.getByTestId('budget-months')).toHaveTextContent('5202 Office Rent');
  });
});
