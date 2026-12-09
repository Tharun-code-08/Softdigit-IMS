import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ReportsPage } from '@/pages/ReportsPage';
import {
  failedQuery,
  idleQuery,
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

const DEAD_STOCK = {
  summary: { totalDeadItems: 1200, totalDeadQty: 150000, totalDeadValue: 2500000, theme: 'High' },
  items: [
    {
      productId: 'p-1', productCode: 'LAMP-1', name: 'Old lamps', category: 'Lighting', supplier: 'Bright Co', currentStock: 1500, unitCost: 400,
      stockValue: 600000, lastSaleDate: null, daysUnsold: 200, severity: 'CRITICAL', recommendation: 'STOP_REORDER',
    },
    {
      productId: 'p-2', productCode: 'FAN-2', name: 'Desk fan', category: 'Appliances', supplier: 'Air Ltd', currentStock: 3, unitCost: 1250.5,
      stockValue: 3751.5, lastSaleDate: '2026-07-01', daysUnsold: 95, severity: 'MEDIUM', recommendation: 'OFFER_DISCOUNT',
    },
  ],
  pagination: { page: 1, limit: 50, totalCount: 2 },
};

const page = () => renderReportTab(<ReportsPage />, 'dead-stock');
const kpi = (label: string) => screen.getByText(label).nextElementSibling;

beforeEach(() => {
  resetReportTestState();
  reportHooks.useDeadStockReport.mockImplementation(() => loadedQuery(DEAD_STOCK));
});

describe('Dead stock report', () => {
  it('shows the money tied up in rupees and each unsold product with its advice', () => {
    page();
    expect(kpi('Items')).toHaveTextContent('1,200');
    expect(kpi('Quantity')).toHaveTextContent('1,50,000');
    expect(kpi('Money tied up')).toHaveTextContent('₹25,00,000');
    expect(kpi('Risk level')).toHaveTextContent('High');

    const lamp = screen.getByRole('row', { name: /LAMP-1/ });
    expect(within(lamp).getByText('Bright Co')).toBeInTheDocument();
    expect(within(lamp).getByText('1,500')).toBeInTheDocument();
    expect(within(lamp).getByText('₹6,00,000.00')).toBeInTheDocument();
    expect(within(lamp).getByText('200')).toBeInTheDocument();
    expect(within(lamp).getByText('Critical')).toBeInTheDocument();
    expect(within(lamp).getByText('Stop ordering')).toBeInTheDocument();
    const fan = screen.getByRole('row', { name: /FAN-2/ });
    expect(within(fan).getByText('₹3,751.50')).toBeInTheDocument();
    expect(within(fan).getByText('Offer discount')).toBeInTheDocument();
  });

  it('says nothing has gone unsold for the picked number of days', async () => {
    reportHooks.useDeadStockReport.mockImplementation(() =>
      loadedQuery({ summary: { totalDeadItems: 0, totalDeadQty: 0, totalDeadValue: 0, theme: 'Low' }, items: [], pagination: { page: 1, limit: 50, totalCount: 0 } }),
    );
    page();
    expect(screen.getByText('Nothing has gone unsold for 90 days.')).toBeInTheDocument();
    expect(kpi('Money tied up')).toHaveTextContent('₹0');
    fireEvent.click(screen.getByRole('button', { name: '180 days' }));
    expect(await screen.findByText('Nothing has gone unsold for 180 days.')).toBeInTheDocument();
  });

  it('shows a skeleton, not an empty table, until the first answer', () => {
    reportHooks.useDeadStockReport.mockImplementation(() => idleQuery());
    page();
    expect(screen.queryByText(/Nothing has gone unsold/)).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows the error with Retry instead of the figures', () => {
    const failed = failedQuery('Dead stock failed');
    reportHooks.useDeadStockReport.mockImplementation(() => failed);
    page();
    expect(screen.getByRole('alert')).toHaveTextContent('Dead stock failed');
    expect(screen.queryByText('Money tied up')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('sends the store, days unsold and sort order to the report', async () => {
    page();
    expect(lastFilters(reportHooks.useDeadStockReport)).toEqual({ shopId: undefined, daysUnsold: 90, sortBy: 'stockValue', page: 1, limit: 50 });

    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    await waitFor(() => expect(lastFilters(reportHooks.useDeadStockReport)).toEqual(expect.objectContaining({ daysUnsold: 30 })));

    await pickSelectOption('Sort by', 'Days unsold (high to low)');
    await waitFor(() => expect(lastFilters(reportHooks.useDeadStockReport)).toEqual(expect.objectContaining({ daysUnsold: 30, sortBy: 'daysUnsold' })));

    await pickSelectOption('Store filter for all reports', 'Airport kiosk');
    await waitFor(() => expect(lastFilters(reportHooks.useDeadStockReport)).toEqual(expect.objectContaining({ shopId: 'shop-2' })));
  });
});
