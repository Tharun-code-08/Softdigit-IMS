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

const LEDGER = {
  rows: [
    { id: 'l-1', date: '2026-11-20T10:00:00.000Z', productCode: 'SUGAR-1', description: 'Sugar 1kg', type: 'GOODS_RECEIPT', inQty: 1000, outQty: 0, balance: 125000, reference: 'GR-0001' },
    { id: 'l-2', date: '2026-11-21T10:00:00.000Z', productCode: 'SUGAR-1', description: 'Sugar 1kg', type: 'GOODS_ISSUE', inQty: 0, outQty: 30, balance: 124970, reference: 'GI-0002' },
  ],
  pagination: { page: 1, limit: 50, totalCount: 2 },
  summary: {},
};

const page = () => renderReportTab(<ReportsPage />, 'stock-ledger');
const search = () => screen.getByRole('searchbox', { name: 'Search product or reference' });

beforeEach(() => {
  resetReportTestState();
  reportHooks.useStockLedger.mockImplementation(() => loadedQuery(LEDGER));
});

describe('Stock ledger report', () => {
  it('lists each movement with its date, signed quantities grouped en-IN, running balance and reference', () => {
    page();
    const receipt = screen.getByRole('row', { name: /GR-0001/ });
    expect(within(receipt).getByText('20 Nov 2026')).toBeInTheDocument();
    expect(within(receipt).getByText('Goods receipt')).toBeInTheDocument();
    expect(within(receipt).getByText('+1,000')).toBeInTheDocument();
    expect(within(receipt).getByText('1,25,000')).toBeInTheDocument();

    const issue = screen.getByRole('row', { name: /GI-0002/ });
    expect(within(issue).getByText('Goods issue')).toBeInTheDocument();
    expect(within(issue).getByText('-30')).toBeInTheDocument();
    expect(within(issue).getAllByText('—')).toHaveLength(1);
  });

  it('says there were no movements, or that the search found none', async () => {
    reportHooks.useStockLedger.mockImplementation(() => loadedQuery({ rows: [], pagination: { page: 1, limit: 50, totalCount: 0 }, summary: {} }));
    page();
    expect(screen.getByText('No stock movements in this period.')).toBeInTheDocument();
    fireEvent.change(search(), { target: { value: 'zzz' } });
    expect(await screen.findByText('No stock movement matches this search.')).toBeInTheDocument();
  });

  it('shows the error with Retry instead of the table', () => {
    const failed = failedQuery('Ledger failed');
    reportHooks.useStockLedger.mockImplementation(() => failed);
    page();
    expect(screen.getByRole('alert')).toHaveTextContent('Ledger failed');
    expect(screen.queryByText('Newest movements first.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('sends the period, store, product and search to the report', async () => {
    page();
    const last30 = rangeForPreset('30d');
    expect(lastFilters(reportHooks.useStockLedger)).toEqual(expect.objectContaining({ dateFrom: last30.from, dateTo: last30.to, page: 1, search: '' }));
    expect(lastFilters(reportHooks.useStockLedger).productId).toBeUndefined();

    pickColumnFilter('PRODUCT', 'SUGAR-1 — Sugar 1kg');
    await waitFor(() => expect(lastFilters(reportHooks.useStockLedger)).toEqual(expect.objectContaining({ productId: 'prod-1' })));

    fireEvent.change(search(), { target: { value: 'GR-0001' } });
    await waitFor(() => expect(lastFilters(reportHooks.useStockLedger)).toEqual(expect.objectContaining({ search: 'GR-0001', productId: 'prod-1' })));

    await pickSelectOption('Period', 'Today');
    const today = rangeForPreset('today');
    await waitFor(() => expect(lastFilters(reportHooks.useStockLedger)).toEqual(expect.objectContaining({ dateFrom: today.from, dateTo: today.to })));

    await pickSelectOption('Store filter for all reports', 'Airport kiosk');
    await waitFor(() => expect(lastFilters(reportHooks.useStockLedger)).toEqual(expect.objectContaining({ shopId: 'shop-2' })));
  });
});
