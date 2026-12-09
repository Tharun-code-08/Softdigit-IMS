import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ReportsPage } from '@/pages/ReportsPage';
import { rangeForPreset } from '@/components/reports/ReportsDateRangeBar';
import {
  failedQuery,
  lastFilters,
  loadedQuery,
  pickSelectOption,
  renderReportTab,
  reportHooks,
  resetReportTestState,
} from './reports-test-utils';

vi.mock('@/hooks/use-reports', async () => (await import('./reports-test-utils')).reportHooksModule());
vi.mock('@/hooks/use-shops', async () => (await import('./reports-test-utils')).shopsModule());
vi.mock('@/hooks/use-product-categories', async () => (await import('./reports-test-utils')).categoriesModule());
vi.mock('@/hooks/use-products', async () => (await import('./reports-test-utils')).productsModule());
vi.mock('@/hooks/use-breadcrumbs', async () => (await import('./reports-test-utils')).breadcrumbsModule());
vi.mock('@/components/AppLayout', async () => (await import('./reports-test-utils')).appLayoutModule());
vi.mock('@/hooks/use-module-config', async () => (await import('./reports-test-utils')).moduleConfigModule());
vi.mock('@/store/authStore', async () => (await import('./reports-test-utils')).authStoreModule());

const PROFITABILITY = {
  summary: { totalRevenue: 2500000, totalCogs: 2000000, totalProfit: 500000, avgMargin: 20, lossMakingProducts: 1, unprofitableValue: 12500 },
  items: [
    {
      productId: 'p-1', productCode: 'SUGAR-1', name: 'Sugar 1kg', category: 'Grocery', unitsSold: 125000, revenue: 2400000, cogs: 1887500, profit: 512500,
      marginPercentage: 21.35, avgSellingPrice: 19.2, avgCostPrice: 15.1, profitRank: 4, recommendation: 'PROMOTE',
    },
    {
      productId: 'p-2', productCode: 'LAMP-1', name: 'Old lamps', category: 'Lighting', unitsSold: 50, revenue: 100000, cogs: 112500, profit: -12500,
      marginPercentage: -12.5, avgSellingPrice: 2000, avgCostPrice: 2250, profitRank: 1, recommendation: 'STOP_SELLING',
    },
  ],
  pagination: { page: 1, limit: 50, totalCount: 2 },
};

const page = () => renderReportTab(<ReportsPage />, 'product-profitability');
const kpi = (label: string) => screen.getByText(label, { selector: 'p' }).nextElementSibling;

beforeEach(() => {
  resetReportTestState();
  reportHooks.useProductProfitability.mockImplementation(() => loadedQuery(PROFITABILITY));
});

describe('Profitability report', () => {
  it('shows revenue, cost and profit in rupees, and each product with its margin', () => {
    page();
    expect(kpi('Revenue')).toHaveTextContent('₹25,00,000');
    expect(kpi('Cost of goods')).toHaveTextContent('₹20,00,000');
    expect(kpi('Profit')).toHaveTextContent('₹5,00,000');
    expect(kpi('Average margin')).toHaveTextContent('20%');
    expect(screen.getByText('₹12,500 lost')).toBeInTheDocument();

    const sugar = screen.getByRole('row', { name: /SUGAR-1/ });
    expect(within(sugar).getByText('1,25,000')).toBeInTheDocument();
    expect(within(sugar).getByText('₹24,00,000.00')).toBeInTheDocument();
    expect(within(sugar).getByText('₹5,12,500.00')).toBeInTheDocument();
    expect(within(sugar).getByText('21.35%')).toBeInTheDocument();
    expect(within(sugar).getByText('Promote')).toBeInTheDocument();

    // A loss reads as a bracketed amount, and as "minus" to a screen reader.
    const lamp = screen.getByRole('row', { name: /LAMP-1/ });
    expect(within(lamp).getByText('(₹12,500.00)')).toBeInTheDocument();
    expect(within(lamp).getByText('minus ₹12,500.00')).toBeInTheDocument();
    expect(within(lamp).getByText('Stop selling')).toBeInTheDocument();

    expect(screen.getByText(/1 product\(s\) selling at a loss, ₹12,500 in total/)).toBeInTheDocument();
    expect(screen.getByText('Overall margin 20.0% · profit on every ₹100 of sales: ₹20')).toBeInTheDocument();
  });

  it('says there were no sales, or no loss-makers when only those are shown', async () => {
    reportHooks.useProductProfitability.mockImplementation(() =>
      loadedQuery({
        summary: { totalRevenue: 0, totalCogs: 0, totalProfit: 0, avgMargin: 0, lossMakingProducts: 0, unprofitableValue: 0 },
        items: [],
        pagination: { page: 1, limit: 50, totalCount: 0 },
      }),
    );
    page();
    expect(screen.getByText('No sales in this period. Try a wider date range.')).toBeInTheDocument();
    expect(screen.getByText('Overall margin 0.0% · profit on every ₹100 of sales: ₹0')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Show loss-makers only' }));
    expect(await screen.findByText('No product sold at a loss in this period.')).toBeInTheDocument();
  });

  it('shows the error with Retry instead of the figures', () => {
    const failed = failedQuery('Profitability failed');
    reportHooks.useProductProfitability.mockImplementation(() => failed);
    page();
    expect(screen.getByRole('alert')).toHaveTextContent('Profitability failed');
    expect(screen.queryByText('Cost of goods')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('sends the period, store, sort order and loss-only switch to the report', async () => {
    page();
    const last30 = rangeForPreset('30d');
    expect(lastFilters(reportHooks.useProductProfitability)).toEqual({
      shopId: undefined, dateFrom: last30.from, dateTo: last30.to, sortBy: 'profit', showLossOnly: undefined, page: 1, limit: 50,
    });

    await pickSelectOption('Sort by', 'Margin % (high to low)');
    await waitFor(() => expect(lastFilters(reportHooks.useProductProfitability)).toEqual(expect.objectContaining({ sortBy: 'margin' })));

    fireEvent.click(screen.getByRole('switch', { name: 'Show loss-makers only' }));
    await waitFor(() => expect(lastFilters(reportHooks.useProductProfitability)).toEqual(expect.objectContaining({ sortBy: 'margin', showLossOnly: true })));

    await pickSelectOption('Period', 'Last 7 days');
    const last7 = rangeForPreset('7d');
    await waitFor(() => expect(lastFilters(reportHooks.useProductProfitability)).toEqual(expect.objectContaining({ dateFrom: last7.from, dateTo: last7.to })));

    await pickSelectOption('Store filter for all reports', 'Main store');
    await waitFor(() => expect(lastFilters(reportHooks.useProductProfitability)).toEqual(expect.objectContaining({ shopId: 'shop-1' })));
  });
});
