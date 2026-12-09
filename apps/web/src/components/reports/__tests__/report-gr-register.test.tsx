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

const GR = {
  rows: [
    { id: 'gr-1', grNumber: 'GR-0001', grDate: '2026-11-20T00:00:00.000Z', supplier: 'Acme Traders', itemCount: 3, totalValue: 150000, status: 'POSTED' },
    { id: 'gr-2', grNumber: 'GR-0002', grDate: '2026-11-22T00:00:00.000Z', supplier: 'Zen Supplies', itemCount: 1, totalValue: 999.5, status: 'DRAFT' },
  ],
  pagination: { page: 1, limit: 50, totalCount: 75 },
  summary: { totalValue: 1234567.5, itemCount: 1500 },
};

const page = () => renderReportTab(<ReportsPage />, 'gr-register');

beforeEach(() => {
  resetReportTestState();
  reportHooks.useGrRegister.mockImplementation(() => loadedQuery(GR));
});

describe('Goods receipts report', () => {
  it('lists each receipt in rupees and totals every page from the API', () => {
    page();
    const acme = screen.getByRole('row', { name: /GR-0001/ });
    expect(within(acme).getByText('Acme Traders')).toBeInTheDocument();
    expect(within(acme).getByText('₹1,50,000.00')).toBeInTheDocument();
    expect(within(acme).getByText('Posted')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /GR-0002/ })).getByText('₹999.50')).toBeInTheDocument();

    const total = screen.getByRole('row', { name: /Total \(all pages\)/ });
    expect(total).toHaveTextContent('1,500');
    expect(total).toHaveTextContent('₹12,34,567.50');
    expect(screen.getByText(/Page 1 of 2 · 75 rows/)).toBeInTheDocument();
  });

  it('says nothing was received, or that the search found nothing', async () => {
    reportHooks.useGrRegister.mockImplementation(() => loadedQuery({ rows: [], pagination: { page: 1, limit: 50, totalCount: 0 }, summary: { totalValue: 0, itemCount: 0 } }));
    page();
    expect(screen.getByText('No goods received in this period.')).toBeInTheDocument();
    expect(screen.queryByText(/^Total( \(all pages\))?$/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search supplier or reference' }), { target: { value: 'zzz' } });
    expect(await screen.findByText('No goods receipt matches this search.')).toBeInTheDocument();
  });

  it('shows the error with Retry instead of the table', () => {
    const failed = failedQuery('GR register failed');
    reportHooks.useGrRegister.mockImplementation(() => failed);
    page();
    expect(screen.getByRole('alert')).toHaveTextContent('GR register failed');
    expect(screen.queryByText('No goods received in this period.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('sends the period, store, GR number, product, category, status and search to the report', async () => {
    page();
    const last30 = rangeForPreset('30d');
    expect(lastFilters(reportHooks.useGrRegister)).toEqual(expect.objectContaining({ dateFrom: last30.from, dateTo: last30.to, page: 1, search: '' }));

    fireEvent.change(screen.getByRole('textbox', { name: 'Filter by GR number' }), { target: { value: 'GR-00' } });
    pickColumnFilter('PRODUCT', 'RICE-5 — Rice 5kg');
    pickColumnFilter('CATEGORY', 'Hardware');
    pickColumnFilter('STATUS', 'Posted');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search supplier or reference' }), { target: { value: 'Acme' } });
    await waitFor(() =>
      expect(lastFilters(reportHooks.useGrRegister)).toEqual(
        expect.objectContaining({ grNumber: 'GR-00', productId: 'prod-2', category: 'Hardware', grStatus: 'POSTED', search: 'Acme' }),
      ),
    );

    await pickSelectOption('Period', 'Last 90 days');
    const last90 = rangeForPreset('90d');
    await waitFor(() => expect(lastFilters(reportHooks.useGrRegister)).toEqual(expect.objectContaining({ dateFrom: last90.from, dateTo: last90.to })));

    await pickSelectOption('Store filter for all reports', 'Main store');
    await waitFor(() => expect(lastFilters(reportHooks.useGrRegister)).toEqual(expect.objectContaining({ shopId: 'shop-1' })));
  });
});
