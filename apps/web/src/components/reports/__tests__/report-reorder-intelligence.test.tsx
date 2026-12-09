import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ReportsPage } from '@/pages/ReportsPage';
import { rangeForPreset } from '@/components/reports/ReportsDateRangeBar';
import {
  authState,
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

const calculation = { salesLast30Days: 3000, avgSalesPerDay: 100, currentStock: 500, daysRemaining: 5, leadTimeDays: 7, safetyStockDays: 3, targetSupplyDays: 30, suggestedOrderQty: 3500, reasoning: '' };
const REORDER = {
  summary: { totalProducts: 1250, urgent: { count: 3, totalOrderQty: 125000 }, warning: { count: 2, totalOrderQty: 400 }, normal: { count: 1245, totalOrderQty: 0 } },
  items: [
    {
      productId: 'p-1', productCode: 'SUGAR-1', name: 'Sugar 1kg', category: 'Grocery', currentStock: 500, minStockLevel: 1000, avgSalesPerDay: 100,
      salesLast30Days: 3000, daysRemaining: 5, suggestedOrderQty: 3500, leadTimeDays: 7, lastRestockDate: null, urgency: 'HIGH', riskScore: 100, calculation,
    },
    {
      productId: 'p-2', productCode: 'SALT-1', name: 'Salt', category: 'Grocery', currentStock: 40, minStockLevel: 0, avgSalesPerDay: 0,
      salesLast30Days: 0, daysRemaining: 999, suggestedOrderQty: 0, leadTimeDays: 7, lastRestockDate: null, urgency: 'LOW', riskScore: 20,
      calculation: { ...calculation, salesLast30Days: 0, avgSalesPerDay: 0, currentStock: 40, daysRemaining: 999, suggestedOrderQty: 0 },
    },
  ],
  pagination: { page: 1, limit: 50, totalCount: 2 },
};

const page = () => renderReportTab(<ReportsPage />, 'reorder-intelligence');
const kpi = (label: string) => screen.getByText(label, { selector: 'p' }).nextElementSibling;

beforeEach(() => {
  resetReportTestState();
  reportHooks.useReorderIntelligence.mockImplementation(() => loadedQuery(REORDER));
});

describe('Reorder intelligence report', () => {
  it('shows the urgency counts and each product with days left and the quantity to order', () => {
    page();
    expect(kpi('Urgent')).toHaveTextContent('3');
    expect(screen.getByText('Order 1,25,000 units')).toBeInTheDocument();
    expect(kpi('Healthy')).toHaveTextContent('1,245');
    expect(kpi('Products')).toHaveTextContent('1,250');

    const sugar = screen.getByRole('row', { name: /SUGAR-1/ });
    expect(within(sugar).getByText('Min 1,000')).toBeInTheDocument();
    expect(within(sugar).getByText('3,500')).toBeInTheDocument();
    expect(within(sugar).getByText('Critical')).toBeInTheDocument();
    // No sales: stock lasts forever, shown as ∞ rather than 999.
    const salt = screen.getByRole('row', { name: /SALT-1/ });
    expect(within(salt).getByText('∞')).toBeInTheDocument();
    expect(within(salt).getByText('Healthy')).toBeInTheDocument();
  });

  it('explains how an order quantity is worked out', () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Show how the order quantity for SUGAR-1 is worked out' }));
    expect(screen.getByText(/× 100 units\/day = 4000 units/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide how the order quantity for SUGAR-1 is worked out' })).toHaveAttribute('aria-expanded', 'true');
  });

  // The API (reports.service.ts reorderIntelligence) averages sales over the picked period and orders for
  // lead time + 30 days (7 + 30), but this screen labels the sales "last 30 days" / "in 30 days", divides by 30
  // and shows a formula with a 3-day safety stock (lead + 3 + 30). Which one is right is a product decision.
  it.todo('labels the sales window and the order formula the way the API works them out for the picked period');

  it('says nothing needs reordering when every product is healthy', () => {
    reportHooks.useReorderIntelligence.mockImplementation(() =>
      loadedQuery({ summary: { totalProducts: 0, urgent: { count: 0, totalOrderQty: 0 }, warning: { count: 0, totalOrderQty: 0 }, normal: { count: 0, totalOrderQty: 0 } }, items: [], pagination: { page: 1, limit: 50, totalCount: 0 } }),
    );
    page();
    expect(screen.getByText('Nothing to reorder: every product has healthy stock.')).toBeInTheDocument();
    expect(screen.getAllByText('Order 0 units')).toHaveLength(2);
  });

  it('shows the error with Retry instead of the figures', () => {
    const failed = failedQuery('Reorder failed');
    reportHooks.useReorderIntelligence.mockImplementation(() => failed);
    page();
    expect(screen.getByRole('alert')).toHaveTextContent('Reorder failed');
    expect(screen.queryByText('Urgent')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refetch).toHaveBeenCalled();
  });

  it('runs on the user’s own store and the period, then on the store and sort picked', async () => {
    page();
    const last30 = rangeForPreset('30d');
    expect(lastFilters(reportHooks.useReorderIntelligence)).toEqual({ shopId: 'shop-1', dateFrom: last30.from, dateTo: last30.to, sortBy: 'urgency', page: 1, limit: 50 });

    await pickSelectOption('Sort by', 'Days remaining (low to high)');
    await waitFor(() => expect(lastFilters(reportHooks.useReorderIntelligence)).toEqual(expect.objectContaining({ sortBy: 'daysLeft' })));

    await pickSelectOption('Store filter for all reports', 'Airport kiosk');
    await waitFor(() => expect(lastFilters(reportHooks.useReorderIntelligence)).toEqual(expect.objectContaining({ shopId: 'shop-2' })));

    await pickSelectOption('Period', 'Last 90 days');
    const last90 = rangeForPreset('90d');
    await waitFor(() => expect(lastFilters(reportHooks.useReorderIntelligence)).toEqual(expect.objectContaining({ shopId: 'shop-2', dateFrom: last90.from, dateTo: last90.to })));
  });

  it('asks for a store instead of running the report when the user has none', () => {
    authState.shopId = null;
    page();
    expect(screen.getByText('Pick a store above to see what to reorder there.')).toBeInTheDocument();
    expect(reportHooks.useReorderIntelligence).not.toHaveBeenCalled();
  });
});
