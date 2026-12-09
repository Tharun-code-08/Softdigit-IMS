import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ReportsPage } from '@/pages/ReportsPage';
import { rangeForPreset } from '@/components/reports/ReportsDateRangeBar';
import {
  failedQuery,
  lastFilters,
  loadedQuery,
  pickColumnFilter,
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

const SALES_SUMMARY = {
  kpis: { totalCount: 1200, totalValue: 1234567, confirmedCount: 700, fulfilledCount: 300 },
  monthly: [{ month: '2026-10', count: 600, totalValue: 600000 }, { month: '2026-11', count: 600, totalValue: 634567 }],
  rows: [
    { id: 'so-1', orderNumber: 'SO-1001', orderDate: '2026-11-20', customer: 'Ravi Stores', status: 'CONFIRMED', totalValue: 150000 },
    { id: 'so-2', orderNumber: 'SO-1002', orderDate: '2026-11-21', customer: 'Asha Traders', status: 'FULFILLED', totalValue: 2500.5 },
  ],
  pagination: { page: 1, limit: 50, totalCount: 1200 },
};

const page = () => renderReportTab(<ReportsPage />, 'sales-orders');

beforeEach(() => {
  resetReportTestState();
  reportHooks.useSalesSummary.mockImplementation(() => loadedQuery(SALES_SUMMARY));
});

describe('Sales report', () => {
  it('shows the KPIs, each sale and the all-pages total in rupees with Indian grouping', () => {
    page();
    expect(screen.getByText('Total orders').nextElementSibling).toHaveTextContent('1,200');
    expect(screen.getByText('Sales value').nextElementSibling).toHaveTextContent('₹12,34,567');
    expect(screen.getByText('Confirmed', { selector: 'p' }).nextElementSibling).toHaveTextContent('700');
    expect(screen.getByText('Fulfilled', { selector: 'p' }).nextElementSibling).toHaveTextContent('300');

    const acme = screen.getByRole('row', { name: /SO-1001/ });
    expect(within(acme).getByText('Ravi Stores')).toBeInTheDocument();
    expect(within(acme).getByText('₹1,50,000.00')).toBeInTheDocument();
    expect(within(acme).getByText('Confirmed')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /SO-1002/ })).getByText('₹2,500.50')).toBeInTheDocument();

    // The footer is the API's total over every page, not the two rows on screen.
    expect(screen.getByRole('row', { name: /Total \(all pages\)/ })).toHaveTextContent('₹12,34,567.00');
  });

  it('says there are no sales when the period has none', () => {
    reportHooks.useSalesSummary.mockImplementation(() =>
      loadedQuery({ kpis: { totalCount: 0, totalValue: 0 }, monthly: [], rows: [], pagination: { page: 1, limit: 50, totalCount: 0 } }),
    );
    page();
    expect(screen.getByText('No sales orders in this period.')).toBeInTheDocument();
    expect(screen.queryByText(/Total \(all pages\)/)).not.toBeInTheDocument();
    expect(screen.getByText('Sales value').nextElementSibling).toHaveTextContent('₹0');
  });

  it('shows the error with Retry and hides the figures', () => {
    const failed = failedQuery('Sales service is down');
    reportHooks.useSalesSummary.mockImplementation(() => failed);
    page();
    expect(screen.getByRole('alert')).toHaveTextContent('Sales service is down');
    expect(screen.queryByText('Total orders')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('sends the period, store, order number, customer and status to the report', async () => {
    page();
    const last30 = rangeForPreset('30d');
    expect(lastFilters(reportHooks.useSalesSummary)).toEqual(expect.objectContaining({ dateFrom: last30.from, dateTo: last30.to, page: 1 }));

    fireEvent.change(screen.getByRole('textbox', { name: 'Filter by order number' }), { target: { value: 'SO-10' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter by customer' }), { target: { value: 'Ravi' } });
    pickColumnFilter('STATUS', 'Fulfilled');
    await waitFor(() =>
      expect(lastFilters(reportHooks.useSalesSummary)).toEqual(expect.objectContaining({ orderNumber: 'SO-10', customer: 'Ravi', salesStatus: 'FULFILLED' })),
    );

    await pickSelectOption('Period', 'Last 7 days');
    const last7 = rangeForPreset('7d');
    await waitFor(() => expect(lastFilters(reportHooks.useSalesSummary)).toEqual(expect.objectContaining({ dateFrom: last7.from, dateTo: last7.to })));

    await pickSelectOption('Store filter for all reports', 'Main store');
    await waitFor(() => expect(lastFilters(reportHooks.useSalesSummary)).toEqual(expect.objectContaining({ shopId: 'shop-1' })));
  });
});
