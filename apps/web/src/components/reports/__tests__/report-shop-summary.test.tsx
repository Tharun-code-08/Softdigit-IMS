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

const SHOP_SUMMARY = [
  { shopId: 'shop-1', shopName: 'Main store', totalProducts: 1500, totalStockValue: 1234567, lowStockCount: 1200, totalGR: 2500, totalGI: 1800, salesValue: 250000.75 },
  { shopId: 'shop-2', shopName: 'Airport kiosk', totalProducts: 40, totalStockValue: 50000, lowStockCount: 3, totalGR: 5, totalGI: 9, salesValue: 0 },
];

const page = () => renderReportTab(<ReportsPage />, 'shop-summary');
/** One store's card: the figure next to a label. */
const figure = (shop: string, label: string) => {
  // The card title sits in the card header, inside the card.
  const card = screen.getByText(shop, { selector: '.tracking-tight' }).parentElement?.parentElement as HTMLElement;
  return within(card).getByText(label).nextElementSibling;
};

beforeEach(() => {
  resetReportTestState();
  reportHooks.useShopSummary.mockImplementation(() => loadedQuery(SHOP_SUMMARY));
});

describe('Shop summary report', () => {
  it('shows each store with its stock and sales value in rupees and counts grouped en-IN', () => {
    page();
    expect(screen.getByText('Stock and sales value by shop')).toBeInTheDocument();
    expect(figure('Main store', 'Products')).toHaveTextContent('1,500');
    expect(figure('Main store', 'Stock value')).toHaveTextContent('₹12,34,567.00');
    expect(figure('Main store', 'Sales value')).toHaveTextContent('₹2,50,000.75');
    expect(figure('Main store', 'Low stock')).toHaveTextContent('1,200');
    expect(figure('Main store', 'Goods receipts')).toHaveTextContent('2,500');
    expect(figure('Main store', 'Goods issues')).toHaveTextContent('1,800');
    expect(figure('Airport kiosk', 'Sales value')).toHaveTextContent('₹0.00');
  });

  it('says there was no store activity when the list is empty', () => {
    reportHooks.useShopSummary.mockImplementation(() => loadedQuery([]));
    page();
    expect(screen.getByText('No store activity in this period.')).toBeInTheDocument();
    expect(screen.queryByText('Stock and sales value by shop')).not.toBeInTheDocument();
  });

  it('shows the error with Retry instead of the cards', () => {
    const failed = failedQuery('Shop summary failed');
    reportHooks.useShopSummary.mockImplementation(() => failed);
    page();
    expect(screen.getByRole('alert')).toHaveTextContent('Shop summary failed');
    expect(screen.queryByText('No store activity in this period.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('asks for the picked period and store', async () => {
    page();
    const last30 = rangeForPreset('30d');
    expect(lastFilters(reportHooks.useShopSummary)).toEqual({ dateFrom: last30.from, dateTo: last30.to });

    await pickSelectOption('Period', 'Last month');
    const lastMonth = rangeForPreset('last-month');
    await waitFor(() => expect(lastFilters(reportHooks.useShopSummary)).toEqual({ dateFrom: lastMonth.from, dateTo: lastMonth.to }));

    await pickSelectOption('Store filter for all reports', 'Airport kiosk');
    await waitFor(() => expect(lastFilters(reportHooks.useShopSummary)).toEqual(expect.objectContaining({ shopId: 'shop-2' })));
  });
});
