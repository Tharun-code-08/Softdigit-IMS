import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { changeField } from '@/test/choose';
import { BalanceSheetPage } from './BalanceSheetPage';
import { CashFlowPage } from './CashFlowPage';
import { ProfitAndLossPage } from './ProfitAndLossPage';

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

const pnlResult = vi.fn();
const bsResult = vi.fn();
const cfResult = vi.fn();
const pnlArgs = vi.fn();
vi.mock('@/hooks/accounting/use-dimensions', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-dimensions')>()),
  useDimensions: () => ({ data: [] }),
  useProfitAndLossByDimension: () => ({ data: undefined, isLoading: false, isError: false }),
}));
vi.mock('@/hooks/accounting/use-financial-statements', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-financial-statements')>()),
  useProfitAndLoss: (filters: unknown) => {
    pnlArgs(filters);
    return pnlResult();
  },
  useBalanceSheet: () => bsResult(),
  useCashFlow: () => cfResult(),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 'shop-1', shopName: 'Main Street' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));

const columns = [
  { label: 'Apr–Jun 2026', from: '2026-04-01', to: '2026-06-30' },
  { label: 'Jul–Sep 2026', from: '2026-07-01', to: '2026-09-30' },
];
const row = (accountId: string, name: string, depth: number, isGroup: boolean, amounts: string[]) => ({ accountId, code: accountId, name, depth, isGroup, amounts });

const renderIn = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('ProfitAndLossPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows income and expenses per period with the net profit, and filters by shop', () => {
    pnlResult.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        from: '2026-04-01',
        to: '2026-09-30',
        periodicity: 'QUARTERLY',
        shopId: null,
        columns,
        income: { rows: [row('4000', 'Income', 0, true, ['1000.00', '1500.00']), row('4101', 'Sales', 1, false, ['1000.00', '1500.00'])], total: ['1000.00', '1500.00'] },
        expense: { rows: [row('5000', 'Expenses', 0, true, ['600.00', '1700.00']), row('5111', 'Cost of Goods Sold', 1, false, ['600.00', '1700.00'])], total: ['600.00', '1700.00'] },
        netProfit: ['400.00', '-200.00'],
      },
    });
    renderIn(<ProfitAndLossPage />);
    const income = screen.getByTestId('pnl-income');
    expect(within(income).getByText('Apr–Jun 2026')).toBeInTheDocument();
    expect(within(income).getByRole('link', { name: 'Sales' })).toHaveAttribute('href', '/accounting/reports/general-ledger?accountId=4101&from=2026-04-01&to=2026-09-30');
    expect(screen.getByTestId('pnl-net-profit')).toHaveTextContent('Net profit (loss)400.00(200.00)minus 200.00');

    changeField(screen.getByLabelText('Shop'), { target: { value: 'shop-1' } });
    expect(pnlArgs).toHaveBeenLastCalledWith(expect.objectContaining({ shopId: 'shop-1', periodicity: 'YEARLY' }));
  });
});

describe('a row of a statement', () => {
  it('opens the ledger of an account, and nothing for a group', () => {
    pnlResult.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        from: '2026-04-01',
        to: '2026-09-30',
        periodicity: 'QUARTERLY',
        shopId: null,
        columns,
        income: { rows: [row('4000', 'Income', 0, true, ['1000.00', '1500.00']), row('4101', 'Sales', 1, false, ['900.00', '1400.00'])], total: ['1000.00', '1500.00'] },
        expense: { rows: [], total: ['0.00', '0.00'] },
        netProfit: ['1000.00', '1500.00'],
      },
    });
    renderIn(<><ProfitAndLossPage /><Where /></>);
    const income = within(screen.getByTestId('pnl-income'));
    fireEvent.click(income.getByText('Income', { selector: 'td' }));
    expect(screen.getByTestId('where').textContent).toBe('/');
    fireEvent.click(income.getByText('900.00'));
    expect(screen.getByTestId('where').textContent).toBe('/accounting/reports/general-ledger?accountId=4101&from=2026-04-01&to=2026-09-30');
  });
});

describe('BalanceSheetPage', () => {
  beforeEach(() => vi.clearAllMocks());

  const bs = (difference: string) => ({
    from: '2026-04-01',
    to: '2026-11-14',
    periodicity: 'YEARLY',
    columns: [{ label: '1 Apr 2026 – 14 Nov 2026', from: '2026-04-01', to: '2026-11-14' }],
    asset: { rows: [row('1161', 'Stock In Hand', 0, false, ['300.00'])], total: ['300.00'] },
    liability: { rows: [row('2111', 'Creditors', 0, false, ['300.00'])], total: ['300.00'] },
    equity: { rows: [], total: ['0.00'] },
    provisionalProfit: ['0.00'],
    totalLiabilitiesAndEquity: ['300.00'],
    difference: [difference],
  });

  it('shows assets against liabilities, equity and unclosed profit', () => {
    bsResult.mockReturnValue({ isLoading: false, isError: false, data: bs('0.00') });
    renderIn(<BalanceSheetPage />);
    expect(screen.getByTestId('bs-asset')).toHaveTextContent('Total assets300.00');
    expect(screen.getByTestId('bs-total-le')).toHaveTextContent('300.00');
    expect(screen.getByTestId('bs-provisional-profit')).toHaveTextContent('Profit not yet closed to equity');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('warns when the two sides differ', () => {
    bsResult.mockReturnValue({ isLoading: false, isError: false, data: bs('5.00') });
    renderIn(<BalanceSheetPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('Assets do not equal liabilities and equity');
  });
});

describe('CashFlowPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('explains the change in cash by activity', () => {
    cfResult.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        from: '2026-04-01',
        to: '2026-11-14',
        sections: [
          { key: 'operating', title: 'Operating activities', lines: [{ label: 'Net profit', amount: '175.00' }, { label: 'Net change in Accounts Receivable', amount: '-75.00' }], total: '100.00' },
          { key: 'investing', title: 'Investing activities', lines: [], total: '0.00' },
          { key: 'financing', title: 'Financing activities', lines: [{ label: 'Net change in Secured Loans', amount: '300.00' }], total: '300.00' },
        ],
        netChange: '400.00',
        openingCash: '1000.00',
        closingCash: '1400.00',
        reconciles: true,
      },
    });
    renderIn(<CashFlowPage />);
    expect(screen.getByText('Net change in Accounts Receivable')).toBeInTheDocument();
    expect(screen.getByTestId('cash-flow-operating')).toHaveTextContent('Net cash from operating activities100.00');
    expect(screen.getByTestId('cash-flow-net')).toHaveTextContent('400.00');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
