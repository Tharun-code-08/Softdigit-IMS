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

const AGING = {
  buckets: [
    { bucket: '0-30', totalValue: 150000 },
    { bucket: '31-60', totalValue: 0 },
    { bucket: '61-90', totalValue: 0 },
    { bucket: '90+', totalValue: 275000.5 },
  ],
  rows: [
    { productCode: 'SUGAR-1', description: 'Sugar 1kg', shopId: 'shop-1', shopName: 'Main store', currentStock: 1200, ageDays: 15, stockValue: 150000 },
    // No shop name from the API: the page looks it up from the store list.
    { productCode: 'LAMP-1', description: 'Old lamps', shopId: 'shop-2', currentStock: 300, ageDays: 120, stockValue: 275000.5 },
  ],
};

const page = () => renderReportTab(<ReportsPage />, 'inventory-aging');

beforeEach(() => {
  resetReportTestState();
  reportHooks.useInventoryAging.mockImplementation(() => loadedQuery(AGING));
});

describe('Inventory aging report', () => {
  it('shows stock value per age bucket, each product and the totals', () => {
    page();
    expect(screen.getByText('0-30 days').nextElementSibling).toHaveTextContent('₹1,50,000');
    expect(screen.getByText('90+ days').nextElementSibling).toHaveTextContent('₹2,75,000.50');

    const sugar = screen.getByRole('row', { name: /SUGAR-1/ });
    expect(within(sugar).getByText('Main store')).toBeInTheDocument();
    expect(within(sugar).getByText('1,200')).toBeInTheDocument();
    expect(within(sugar).getByText('₹1,50,000.00')).toBeInTheDocument();
    const lamp = screen.getByRole('row', { name: /LAMP-1/ });
    expect(within(lamp).getByText('Airport kiosk')).toBeInTheDocument();
    expect(within(lamp).getByText('120')).toBeInTheDocument();

    const total = screen.getByRole('row', { name: /^Total/ });
    expect(total).toHaveTextContent('1,500');
    expect(total).toHaveTextContent('₹4,25,000.50');
  });

  it('says there is no stock to age, or none in the picked bucket', async () => {
    reportHooks.useInventoryAging.mockImplementation(() => loadedQuery({ buckets: [], rows: [] }));
    page();
    expect(screen.getByText('No stock on hand to age.')).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /^Total/ })).not.toBeInTheDocument();

    pickColumnFilter('BUCKET', '90+ days');
    expect(await screen.findByText('No stock has been sitting 90+ days.')).toBeInTheDocument();
  });

  it('shows the error with Retry instead of the table', () => {
    const failed = failedQuery('Aging failed');
    reportHooks.useInventoryAging.mockImplementation(() => failed);
    page();
    expect(screen.getByRole('alert')).toHaveTextContent('Aging failed');
    expect(screen.queryByText('No stock on hand to age.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('sends the picked age bucket and store, and no period', async () => {
    page();
    expect(lastFilters(reportHooks.useInventoryAging).agingBucket).toBeUndefined();
    // Stock as it stands today: there is no period picker on this report.
    expect(screen.queryByRole('combobox', { name: 'Period' })).not.toBeInTheDocument();

    pickColumnFilter('BUCKET', '61–90 days');
    await waitFor(() => expect(lastFilters(reportHooks.useInventoryAging)).toEqual(expect.objectContaining({ agingBucket: '61-90' })));

    await pickSelectOption('Store filter for all reports', 'Airport kiosk');
    await waitFor(() => expect(lastFilters(reportHooks.useInventoryAging)).toEqual(expect.objectContaining({ agingBucket: '61-90', shopId: 'shop-2' })));

    pickColumnFilter('BUCKET', 'All');
    await waitFor(() => expect(lastFilters(reportHooks.useInventoryAging).agingBucket).toBeUndefined());
  });
});
