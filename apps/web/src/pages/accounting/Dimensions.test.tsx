import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { choose, changeField } from '@/test/choose';
import type { GlAccount } from '@/hooks/accounting/use-accounting-status';
import type { Dimension } from '@/hooks/accounting/use-dimensions';
import { DimensionsPage } from './DimensionsPage';
import { emptyLine, linesProblem, toLineInputs } from './JournalLinesEditor';
import { ProfitAndLossPage } from './ProfitAndLossPage';
import { TrialBalancePage } from './TrialBalancePage';

const perms = { close: true };
const dims = { list: [] as Dimension[] };
const mutate = { createDimension: vi.fn(), updateDimension: vi.fn(), deleteDimension: vi.fn(), createValue: vi.fn(), updateValue: vi.fn(), deleteValue: vi.fn() };
const pnlArgs = vi.fn();
const splitArgs = vi.fn();
const tbArgs = vi.fn();
const tbResult = vi.fn();

vi.mock('@/hooks/accounting/use-dimensions', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-dimensions')>()),
  useDimensions: () => ({ data: dims.list, isLoading: false, isError: false }),
  useCreateDimension: () => ({ mutate: mutate.createDimension, isPending: false }),
  useUpdateDimension: () => ({ mutate: mutate.updateDimension, isPending: false }),
  useDeleteDimension: () => ({ mutateAsync: async (...args: unknown[]) => mutate.deleteDimension(...args), isPending: false }),
  useCreateDimensionValue: () => ({ mutate: mutate.createValue, isPending: false }),
  useUpdateDimensionValue: () => ({ mutate: mutate.updateValue, isPending: false }),
  useDeleteDimensionValue: () => ({ mutateAsync: async (...args: unknown[]) => mutate.deleteValue(...args), isPending: false }),
  useProfitAndLossByDimension: (q: { dimensionId: string }) => {
    splitArgs(q);
    return q.dimensionId
      ? {
          isLoading: false,
          isError: false,
          data: {
            from: '2026-04-01',
            to: '2026-11-30',
            shopId: null,
            dimension: { id: 'd-proj', name: 'Project' },
            columns: [
              { valueId: 'v-1', label: 'P-1 Fit-out', kind: 'VALUE' },
              { valueId: null, label: 'No Project', kind: 'NONE' },
              { valueId: null, label: 'Total', kind: 'TOTAL' },
            ],
            income: { rows: [{ accountId: '4101', code: '4101', name: 'Sales', depth: 0, isGroup: false, amounts: ['8000.00', '0.00', '8000.00'] }], total: ['8000.00', '0.00', '8000.00'] },
            expense: { rows: [{ accountId: '5202', code: '5202', name: 'Office Rent', depth: 0, isGroup: false, amounts: ['3000.00', '500.00', '3500.00'] }], total: ['3000.00', '500.00', '3500.00'] },
            netProfit: ['5000.00', '-500.00', '4500.00'],
          },
        }
      : { data: undefined, isLoading: false, isError: false };
  },
}));
vi.mock('@/hooks/accounting/use-financial-statements', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-financial-statements')>()),
  useProfitAndLoss: (filters: unknown, enabled: boolean) => {
    pnlArgs(filters, enabled);
    return { data: undefined, isLoading: false, isError: false };
  },
}));
vi.mock('@/hooks/accounting/use-journal-entries', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-journal-entries')>()),
  useTrialBalance: (...args: unknown[]) => {
    tbArgs(...args);
    return tbResult();
  },
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => perms.close }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const project = (over: Partial<Dimension> = {}): Dimension => ({
  id: 'd-proj',
  name: 'Project',
  requiredOnPnl: false,
  isActive: true,
  sortOrder: 0,
  values: [
    { id: 'v-1', dimensionId: 'd-proj', code: 'P-1', name: 'Fit-out', isActive: true },
    { id: 'v-0', dimensionId: 'd-proj', code: 'P-0', name: 'Old site', isActive: false },
  ],
  ...over,
});
const renderIn = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('DimensionsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.close = true;
    dims.list = [];
  });

  it('starts empty, and adds a dimension that can be required', () => {
    renderIn(<DimensionsPage />);
    expect(screen.getByTestId('no-dimensions')).toHaveTextContent('Add one, such as Project');
    fireEvent.click(screen.getByRole('button', { name: 'New dimension' }));
    changeField(screen.getByLabelText('Dimension name'), { target: { value: ' Project ' } });
    fireEvent.click(within(screen.getByTestId('new-dimension')).getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Add dimension' }));
    expect(mutate.createDimension).toHaveBeenCalledWith({ name: 'Project', requiredOnPnl: true }, expect.anything());
  });

  it('lists values, adds one, and stops using or deletes one', () => {
    dims.list = [project()];
    renderIn(<DimensionsPage />);
    const card = screen.getByTestId('dimension-Project');
    expect(within(card).getByText('Old site').closest('tr')).toHaveTextContent('(not in use)');
    changeField(within(card).getByLabelText('New Project code'), { target: { value: 'P-2' } });
    changeField(within(card).getByLabelText('New Project name'), { target: { value: 'Launch' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Add value' }));
    expect(mutate.createValue).toHaveBeenCalledWith({ dimensionId: 'd-proj', code: 'P-2', name: 'Launch' }, expect.anything());
    fireEvent.click(within(card).getByRole('button', { name: 'Stop using P-1' }));
    expect(mutate.updateValue).toHaveBeenCalledWith({ id: 'v-1', isActive: false }, expect.anything());
    fireEvent.click(within(card).getByRole('button', { name: 'Use again P-0' }));
    expect(mutate.updateValue).toHaveBeenLastCalledWith({ id: 'v-0', isActive: true }, expect.anything());
    fireEvent.click(within(card).getByRole('button', { name: 'Delete P-1' }));
    expect(mutate.deleteValue).toHaveBeenCalledWith('v-1');
    fireEvent.click(within(card).getByRole('checkbox'));
    expect(mutate.updateDimension).toHaveBeenCalledWith({ id: 'd-proj', requiredOnPnl: true }, expect.anything());
  });

  it('stops at five dimensions, and is read-only without accounting:close', () => {
    dims.list = Array.from({ length: 5 }, (_, i) => project({ id: `d-${i}`, name: `Dim ${i}`, values: [] }));
    const { unmount } = renderIn(<DimensionsPage />);
    expect(screen.getByRole('button', { name: 'New dimension' })).toBeDisabled();
    unmount();
    perms.close = false;
    renderIn(<DimensionsPage />);
    expect(screen.queryByRole('button', { name: 'New dimension' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add value' })).not.toBeInTheDocument();
  });
});

describe('dimensions in reports', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dims.list = [project()];
  });

  it('splits the profit and loss into one column per project', () => {
    renderIn(<ProfitAndLossPage />);
    changeField(screen.getByLabelText('Columns'), { target: { value: 'dim:d-proj' } });
    expect(splitArgs).toHaveBeenLastCalledWith(expect.objectContaining({ dimensionId: 'd-proj' }));
    // The by-period statement is not fetched meanwhile.
    expect(pnlArgs).toHaveBeenLastCalledWith(expect.anything(), false);
    const expense = screen.getByTestId('pnl-expense');
    expect(within(expense).getByText('P-1 Fit-out')).toBeInTheDocument();
    expect(within(expense).getByText('No Project')).toBeInTheDocument();
    expect(screen.getByTestId('pnl-net-profit')).toHaveTextContent('5,000.00(500.00)minus 500.004,500.00');
    expect(screen.getByTestId('pnl-split-note')).toHaveTextContent('from journals, invoices, credit notes and bills');
    // A split has no value filter.
    expect(screen.queryByLabelText('Dimension')).not.toBeInTheDocument();
  });

  it('filters the trial balance by a value, and does not call an unbalanced filtered one broken', () => {
    tbResult.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        from: '2026-04-01',
        to: '2026-11-30',
        dimension: { id: 'd-proj', name: 'Project', valueId: 'v-1', valueLabel: 'P-1 Fit-out' },
        balanced: false,
        rows: [{ accountId: 'a', code: '5202', name: 'Office Rent', rootType: 'EXPENSE', accountType: null, parentId: null, opening: { debit: '0', credit: '0' }, period: { debit: '3000', credit: '0' }, closing: { debit: '3000', credit: '0' } }],
        totals: { opening: { debit: '0', credit: '0' }, period: { debit: '3000', credit: '0' }, closing: { debit: '3000', credit: '0' } },
      },
    });
    renderIn(<TrialBalancePage />);
    choose(screen.getByLabelText('Dimension'), /^Project/);
    fireEvent.keyDown(screen.getByLabelText('Project value'), { key: 'Enter' });
    expect(screen.getByRole('option', { name: 'No Project' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /P-1/ }));
    expect(tbArgs).toHaveBeenLastCalledWith('', '', { dimensionId: 'd-proj', dimensionValue: 'v-1' });
    expect(screen.getByTestId('dimension-filter-note')).toHaveTextContent('Only lines with Project: P-1 Fit-out. Debits and credits need not match');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('dimensions on journal lines', () => {
  const account = (id: string, rootType: GlAccount['rootType']): GlAccount => ({ id, code: id, name: id === 'rent' ? 'Office Rent' : 'Cash', parentId: null, rootType, accountType: null, isGroup: false, isFrozen: false, isActive: true, templateKey: null });
  const byId = new Map([
    ['rent', account('rent', 'EXPENSE')],
    ['cash', account('cash', 'ASSET')],
  ]);
  const line = (accountId: string, debit: string, credit: string, dimensions: Record<string, string> = {}) => ({ ...emptyLine(), accountId, debit, credit, shopId: 's', dimensions });

  it('sends the chosen values and leaves out blank ones', () => {
    const inputs = toLineInputs([line('rent', '100', '', { 'd-proj': 'v-1', 'd-dept': '' }), line('cash', '', '100', { 'd-proj': '' })], byId);
    expect(inputs[0].dimensions).toEqual({ 'd-proj': 'v-1' });
    expect(inputs[1].dimensions).toBeUndefined();
  });

  it('asks for a required dimension on income and expense lines only', () => {
    const required = [project({ requiredOnPnl: true })];
    expect(linesProblem([line('rent', '100', ''), line('cash', '', '100')], byId, required)).toBe('Line 1: choose a Project.');
    expect(linesProblem([line('rent', '100', '', { 'd-proj': 'v-1' }), line('cash', '', '100')], byId, required)).toBeNull();
    expect(linesProblem([line('rent', '100', ''), line('cash', '', '100')], byId, [project({ requiredOnPnl: true, isActive: false })])).toBeNull();
    expect(linesProblem([line('rent', '100', ''), line('cash', '', '100')], byId)).toBeNull();
  });
});
