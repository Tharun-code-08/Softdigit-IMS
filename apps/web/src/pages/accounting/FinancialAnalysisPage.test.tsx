import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { changeField } from '@/test/choose';
import { type BranchStatement, type FinancialRatios, type GrossProfit, type Profitability, ratioText } from '@/hooks/accounting/use-financial-analysis';
import { FinancialAnalysisPage } from './FinancialAnalysisPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <FinancialAnalysisPage />
    </MemoryRouter>,
  );

const calls = { ratios: vi.fn(), profitability: vi.fn(), branch: vi.fn(), gross: vi.fn() };
let ratios: FinancialRatios;
let profitability: Profitability;
let branch: BranchStatement;
let gross: GrossProfit;

vi.mock('@/hooks/accounting/use-financial-analysis', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-financial-analysis')>()),
  useFinancialRatios: (range: unknown) => {
    calls.ratios(range);
    return { data: ratios, isLoading: false, isError: false };
  },
  useProfitability: (range: unknown, dimension: string) => {
    calls.profitability(range, dimension);
    return { data: profitability, isLoading: false, isError: false };
  },
  useBranchStatement: (range: unknown, statement: string) => {
    calls.branch(range, statement);
    return { data: branch, isLoading: false, isError: false };
  },
  useGrossProfit: (range: unknown, groupBy: string) => {
    calls.gross(range, groupBy);
    return { data: gross, isLoading: false, isError: false };
  },
  downloadAnalysisCsv: vi.fn(),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/lib/local-date', () => ({ localDateString: () => '2026-11-16' }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const figures = (income: string, direct: string, indirect: string) => {
  const gross = Number(income) - Number(direct);
  const net = gross - Number(indirect);
  return { income, directExpense: direct, grossProfit: gross.toFixed(2), indirectExpense: indirect, netProfit: net.toFixed(2), netMargin: Number(income) > 0 ? ((net * 100) / Number(income)).toFixed(2) : null };
};

describe('FinancialAnalysisPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ratios = {
      from: '2025-04-01',
      to: '2026-11-16',
      columns: [
        { label: 'FY 2025-26', from: '2025-04-01', to: '2026-03-31' },
        { label: 'FY 2026-27 (2026-04-01 to 2026-11-16)', from: '2026-04-01', to: '2026-11-16' },
      ],
      ratios: [
        { key: 'CURRENT_RATIO', group: 'LIQUIDITY', label: 'Current ratio', unit: 'TIMES', formula: 'Current assets ÷ current liabilities', values: [{ value: '1.84' }, { value: '2.10' }] },
        { key: 'GROSS_MARGIN', group: 'PROFITABILITY', label: 'Gross profit margin', unit: 'PERCENT', formula: '(Direct income − direct expenses) ÷ direct income', values: [{ value: '38.50' }, { value: '40.00' }] },
        { key: 'INVENTORY_DAYS', group: 'TURNOVER', label: 'Inventory days', unit: 'DAYS', formula: 'Days in the period ÷ inventory turnover', values: [{ value: '61.20' }, { value: null, reason: 'No stock' }] },
      ],
      inputs: [{}, {}],
      missing: [],
    };
    profitability = {
      from: '2026-04-01',
      to: '2026-11-16',
      dimension: 'SHOP',
      rows: [
        { id: 's-a', code: '001', name: 'Main Shop', depth: 0, isGroup: false, ...figures('100000.00', '60000.00', '15000.00') },
        { id: 's-b', code: '002', name: 'Anna Nagar', depth: 0, isGroup: false, ...figures('40000.00', '0.00', '55000.00') },
      ],
      total: figures('140000.00', '60000.00', '70000.00'),
    };
    branch = {
      statement: 'PROFIT_AND_LOSS',
      from: '2026-04-01',
      to: '2026-11-16',
      columns: [
        { shopId: 's-a', label: 'Main Shop' },
        { shopId: 's-b', label: 'Anna Nagar' },
        { shopId: null, label: 'Total', total: true },
      ],
      sections: [
        { key: 'income', title: 'Income', rows: [{ accountId: 'a-sales', code: '4101', name: 'Sales', depth: 0, isGroup: false, amounts: ['100000.00', '40000.00', '140000.00'] }], total: ['100000.00', '40000.00', '140000.00'] },
        { key: 'expense', title: 'Expenses', rows: [{ accountId: 'a-rent', code: '5202', name: 'Office Rent', depth: 0, isGroup: false, amounts: ['10000.00', '0.00', '10000.00'] }], total: ['75000.00', '55000.00', '130000.00'] },
      ],
      netProfit: ['25000.00', '-15000.00', '10000.00'],
    };
    gross = {
      from: '2026-04-01',
      to: '2026-11-16',
      groupBy: 'INVOICE',
      rows: [
        { key: 'i-1', label: 'INV-00014', detail: '2026-11-10', revenue: '150.00', cost: '90.00', grossProfit: '60.00', margin: '40.00', estimatedRevenue: '0.00', lines: 1 },
        { key: 'i-2', label: 'INV-00015', detail: '2026-11-16', revenue: '190.00', cost: '68.00', grossProfit: '122.00', margin: '64.21', estimatedRevenue: '90.00', lines: 2 },
        { key: 'i-3', label: 'INV-00016', detail: '2026-11-16', revenue: '40.00', cost: '55.00', grossProfit: '-15.00', margin: '-37.50', estimatedRevenue: '40.00', lines: 1 },
      ],
      total: { revenue: '380.00', cost: '213.00', grossProfit: '167.00', margin: '43.95', estimatedRevenue: '130.00', lines: 4 },
      revenueByBasis: { SHIPPED: '150.00', AVERAGE: '130.00', NONE: '100.00' },
      creditNotes: { count: 1, amount: '25.00' },
    };
  });

  it('shows the ratios for each fiscal year, by group, with the reason when one has no value', () => {
    render();
    const table = screen.getByTestId('ratios-table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Ratio', 'FY 2025-26', 'FY 2026-27 (1 Apr 2026 – 16 Nov 2026)']);
    expect(table).toHaveTextContent('LiquidityCurrent ratioCurrent assets ÷ current liabilities1.842.10');
    expect(table).toHaveTextContent('Gross profit margin(Direct income − direct expenses) ÷ direct income38.50%40.00%');
    expect(table).toHaveTextContent('TurnoverInventory daysDays in the period ÷ inventory turnover61.20 days—No stock');
    expect(screen.queryByTestId('ratios-missing')).not.toBeInTheDocument();
  });

  it('says which parts of the chart the ratios could not find', () => {
    ratios = { ...ratios, missing: ['loans (the group above Secured Loans)'] };
    render();
    expect(screen.getByTestId('ratios-missing')).toHaveTextContent('Some ratios cannot be worked out: the chart has no loans (the group above Secured Loans).');
  });

  it('passes the chosen range to the reports', () => {
    render();
    changeField(screen.getByLabelText('From'), { target: { value: '2025-04-01' } });
    changeField(screen.getByLabelText('To'), { target: { value: '2026-03-31' } });
    expect(calls.ratios).toHaveBeenLastCalledWith({ from: '2025-04-01', to: '2026-03-31' });
  });

  it('shows profitability by shop, a loss in red, and switches to cost centers', () => {
    render();
    fireEvent.click(screen.getByRole('tab', { name: 'Profitability' }));
    const [main, anna] = within(screen.getByTestId('profitability-table')).getAllByRole('row').slice(1, 3);
    expect(main).toHaveTextContent('Main Shop1,00,000.0060,000.0040,000.0015,000.0025,000.0025.00%');
    expect(anna).toHaveTextContent('Anna Nagar40,000.000.0040,000.0055,000.00-15,000.00-37.50%');
    expect(within(anna).getByText('-15,000.00')).toHaveClass('text-destructive');
    expect(screen.getByTestId('profitability-table')).toHaveTextContent('Total1,40,000.0060,000.0080,000.0070,000.0010,000.007.14%');
    changeField(screen.getByLabelText('Profitability by'), { target: { value: 'COST_CENTER' } });
    expect(calls.profitability).toHaveBeenLastCalledWith({ from: undefined, to: undefined }, 'COST_CENTER');
  });

  it('shows the profit and loss with a column per shop, and the balance sheet on request', () => {
    render();
    fireEvent.click(screen.getByRole('tab', { name: 'Statements by shop' }));
    const table = screen.getByTestId('branch-table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Account', 'Main Shop', 'Anna Nagar', 'Total']);
    expect(table).toHaveTextContent('4101 Sales1,00,000.0040,000.001,40,000.00');
    // A nil amount is left blank.
    expect(table).toHaveTextContent('5202 Office Rent10,000.0010,000.00');
    expect(screen.getByTestId('branch-result')).toHaveTextContent('Net profit25,000.00-15,000.0010,000.00');
    changeField(screen.getByLabelText('Statement'), { target: { value: 'BALANCE_SHEET' } });
    expect(calls.branch).toHaveBeenLastCalledWith({ from: undefined, to: undefined }, 'BALANCE_SHEET');
    expect(screen.getByText(/a shop’s column does not balance on its own; the total does/)).toBeInTheDocument();
  });

  it('shows gross profit by invoice, marks estimated costs, says how revenue was costed, and regroups', () => {
    render();
    fireEvent.click(screen.getByRole('tab', { name: 'Gross profit' }));
    const table = screen.getByTestId('gross-table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Invoice', 'Date', 'Revenue', 'Cost', 'Gross profit', 'Margin']);
    const [shipped, partly, loss] = within(table).getAllByRole('row').slice(1, 4);
    expect(shipped).toHaveTextContent('INV-0001410 Nov 2026150.0090.0060.0040.00%');
    expect(partly).toHaveTextContent('INV-00015partly estimated16 Nov 2026190.0068.00122.0064.21%');
    expect(loss).toHaveTextContent('INV-00016estimated cost');
    expect(within(loss).getByText('-15.00')).toHaveClass('text-destructive');
    expect(table).toHaveTextContent('Total380.00213.00167.0043.95%');
    expect(screen.getByTestId('gross-basis')).toHaveTextContent('Revenue costed at what shipped 150.00 · at the average cost (an estimate) 130.00 · with no goods 100.00 · 1 credit note for 25.00 in the range, not taken off.');
    changeField(screen.getByLabelText('Gross profit by'), { target: { value: 'PRODUCT' } });
    expect(calls.gross).toHaveBeenLastCalledWith({ from: undefined, to: undefined }, 'PRODUCT');
  });

  it('writes a ratio with its unit', () => {
    expect(ratioText({ value: '4.17' }, 'TIMES')).toBe('4.17');
    expect(ratioText({ value: '40.00' }, 'PERCENT')).toBe('40.00%');
    expect(ratioText({ value: '60.83' }, 'DAYS')).toBe('60.83 days');
    expect(ratioText({ value: null, reason: 'No stock' }, 'DAYS')).toBe('—');
  });
});
