import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ReportsPage } from '@/pages/ReportsPage';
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

const LOW_STOCK = {
  rows: [
    { id: 'p1', productCode: 'SUGAR-1', description: 'Sugar 1kg', category: 'Grocery', currentStock: 2, minStockLevel: 10 },
    { id: 'p2', productCode: 'RICE-5', description: 'Rice 5kg', category: 'Grocery', currentStock: 0, minStockLevel: 4 },
    { id: 'p3', productCode: 'NAIL-9', description: 'Nails', category: 'Hardware', currentStock: 5, minStockLevel: 5 },
  ],
  summary: { bands: { 'Out of stock': 40000, Critical: 60000, 'Very low': 0, Low: 25000 } },
  pagination: { page: 1, limit: 50, totalCount: 125000 },
};

const page = () => renderReportTab(<ReportsPage />, 'low-stock');
const rowFor = (code: string) => screen.getByRole('row', { name: new RegExp(code) });

beforeEach(() => {
  resetReportTestState();
  reportHooks.useLowStockReport.mockImplementation(() => loadedQuery(LOW_STOCK));
});

describe('Low stock report', () => {
  it('lists each product with its shortfall and severity, and counts every page in Indian grouping', () => {
    page();
    // Counts over every page, grouped en-IN (1,25,000), not just the 3 rows on screen.
    expect(screen.getByText('Severity breakdown · 1,25,000 items')).toBeInTheDocument();
    expect(screen.getByText(/Page 1 of 2,500 · 1,25,000 rows/)).toBeInTheDocument();

    const sugar = rowFor('SUGAR-1');
    expect(within(sugar).getByText('Sugar 1kg')).toBeInTheDocument();
    expect(within(sugar).getByText('-8')).toBeInTheDocument();
    expect(within(sugar).getByText('Critical')).toBeInTheDocument();
    expect(within(rowFor('RICE-5')).getByText('Out of stock')).toBeInTheDocument();
  });

  it('shows no negative zero for a product sitting exactly at its minimum', () => {
    page();
    const nails = rowFor('NAIL-9');
    expect(within(nails).queryByText('-0')).not.toBeInTheDocument();
    expect(within(nails).getByText('0')).toBeInTheDocument();
    expect(within(nails).getByText('Low')).toBeInTheDocument();
  });

  it('says nothing is below minimum when there are no rows, and that the search found nothing when searching', async () => {
    reportHooks.useLowStockReport.mockImplementation(() => loadedQuery({ rows: [], summary: { bands: {} }, pagination: { page: 1, limit: 50, totalCount: 0 } }));
    page();
    expect(screen.getByText('No product is below its minimum stock level.')).toBeInTheDocument();
    expect(screen.queryByText(/Severity breakdown/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search product code or name' }), { target: { value: 'zzz' } });
    expect(await screen.findByText('No low-stock product matches this search.')).toBeInTheDocument();
  });

  it('shows the error with Retry instead of an empty table', () => {
    const failed = failedQuery('Low stock service is down');
    reportHooks.useLowStockReport.mockImplementation(() => failed);
    page();
    expect(screen.getByRole('alert')).toHaveTextContent('Low stock service is down');
    expect(screen.queryByText('No product is below its minimum stock level.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('passes the store, category and search to the report', async () => {
    page();
    expect(lastFilters(reportHooks.useLowStockReport)).toEqual(expect.objectContaining({ page: 1, search: '' }));
    expect(lastFilters(reportHooks.useLowStockReport).shopId).toBeUndefined();
    expect(lastFilters(reportHooks.useLowStockReport).category).toBeUndefined();

    pickColumnFilter('CATEGORY', 'Grocery');
    await waitFor(() => expect(lastFilters(reportHooks.useLowStockReport)).toEqual(expect.objectContaining({ category: 'Grocery' })));

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search product code or name' }), { target: { value: 'sugar' } });
    await waitFor(() => expect(lastFilters(reportHooks.useLowStockReport)).toEqual(expect.objectContaining({ search: 'sugar', category: 'Grocery' })));

    await pickSelectOption('Store filter for all reports', 'Airport kiosk');
    await waitFor(() => expect(lastFilters(reportHooks.useLowStockReport)).toEqual(expect.objectContaining({ shopId: 'shop-2' })));
  });

  it('asks the next server page when Next is clicked', async () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(lastFilters(reportHooks.useLowStockReport)).toEqual(expect.objectContaining({ page: 2 })));
  });
});
