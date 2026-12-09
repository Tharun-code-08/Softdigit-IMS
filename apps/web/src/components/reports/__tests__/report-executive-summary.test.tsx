import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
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

const SUMMARY = {
  kpis: [
    { key: 'revenue', label: 'Revenue', value: 2500000.4, priorValue: 2000000 },
    { key: 'sales_orders', label: 'Sales orders', value: 1500, priorValue: 1500 },
    { key: 'low_stock', label: 'Low stock items', value: 12, priorValue: 8 },
    { key: 'customers', label: 'Active customers', value: 125000 },
  ],
  alerts: [{ label: 'overdue invoices', count: 4 }],
  systemHealth: { negativeStockCount: 2, failedEmailCount: 0, pendingOutboxCount: 1200, staleDraftCount: 3 },
  rankings: { topSuppliers: [{ label: 'Acme Traders', value: 500000 }], topCustomers: [] },
};

const page = () => renderReportTab(<ReportsPage />, 'executive-summary');

beforeEach(() => {
  resetReportTestState();
  reportHooks.useExecutiveSummary.mockImplementation(() => loadedQuery(SUMMARY));
});

describe('Executive summary report', () => {
  it('shows money KPIs in rupees, counts grouped en-IN, and the trend against the period before', () => {
    page();
    const revenue = screen.getByRole('button', { name: 'Revenue: ₹25,00,000. Open Sales' });
    expect(revenue).toHaveTextContent('▲ +25% vs prior 30 days');
    expect(screen.getByRole('button', { name: /^Sales orders: 1,500\./ })).toHaveTextContent('■ No change vs prior 30 days');
    // A figure with no report behind it is not a button.
    expect(screen.getByText('Active customers').closest('div')?.parentElement).toHaveTextContent('1,25,000');
    expect(screen.queryByRole('button', { name: /Active customers/ })).not.toBeInTheDocument();

    expect(screen.getByText('overdue invoices').nextElementSibling).toHaveTextContent('4');
    expect(screen.getByText('Pending outbox events').nextElementSibling).toHaveTextContent('1,200');
    expect(screen.getByText('Failed emails (7d)').nextElementSibling).toHaveTextContent('0');
  });

  it('names the real length of the comparison period, not always 30 days', async () => {
    page();
    await pickSelectOption('Period', 'Last 7 days');
    expect(await screen.findByRole('button', { name: /^Revenue:/ })).toHaveTextContent('▲ +25% vs prior 7 days');
  });

  it('opens the report behind a KPI', () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: /^Low stock items: 12\. Open Low stock/ }));
    expect(screen.getByRole('heading', { name: 'Low stock', level: 1 })).toBeInTheDocument();
  });

  it('says there are no alerts and no rankings for an empty period', () => {
    reportHooks.useExecutiveSummary.mockImplementation(() => loadedQuery({ kpis: [], alerts: [], systemHealth: {}, rankings: {} }));
    page();
    expect(screen.getByText('No alerts for the selected period.')).toBeInTheDocument();
    expect(screen.getByText('No purchase orders in this period. Try a wider date range.')).toBeInTheDocument();
    expect(screen.getByText('No sales in this period. Try a wider date range.')).toBeInTheDocument();
    expect(screen.getByText('Negative stock items').nextElementSibling).toHaveTextContent('0');
  });

  it('shows the error with Retry instead of the summary', () => {
    const failed = failedQuery('Summary failed');
    reportHooks.useExecutiveSummary.mockImplementation(() => failed);
    page();
    expect(screen.getByRole('alert')).toHaveTextContent('Summary failed');
    expect(screen.queryByText('Critical alerts')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('asks for the picked period and store', async () => {
    page();
    const last30 = rangeForPreset('30d');
    expect(lastFilters(reportHooks.useExecutiveSummary)).toEqual({ dateFrom: last30.from, dateTo: last30.to });

    await pickSelectOption('Period', 'Last 90 days');
    const last90 = rangeForPreset('90d');
    await waitFor(() => expect(lastFilters(reportHooks.useExecutiveSummary)).toEqual({ dateFrom: last90.from, dateTo: last90.to }));

    await pickSelectOption('Store filter for all reports', 'Airport kiosk');
    await waitFor(() => expect(lastFilters(reportHooks.useExecutiveSummary)).toEqual(expect.objectContaining({ shopId: 'shop-2', dateFrom: last90.from })));
  });
});
