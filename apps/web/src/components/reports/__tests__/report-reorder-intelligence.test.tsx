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

const calculation = {
  salesLast30Days: 3000, periodDays: 30, avgSalesPerDay: 100, currentStock: 500, daysRemaining: 5, leadTimeDays: 7, safetyStockDays: 3, targetSupplyDays: 30, suggestedOrderQty: 3500,
  reasoning: 'Lead time (7) + safety (3) + target (30) = 40 days × 100/day = 4000 qty. Minus current (500) = 3500',
};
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

  it('says what is on the way, how much of it is only a draft, and what is asked for', () => {
    const [sugar, salt] = REORDER.items;
    reportHooks.useReorderIntelligence.mockImplementation(() =>
      loadedQuery({ ...REORDER, items: [{ ...sugar, onOrder: 1200, onDraftOrder: 200, requested: 40 }, { ...salt, onOrder: 0, onDraftOrder: 0, requested: 0 }] }),
    );
    page();
    const column = screen.getAllByRole('columnheader').findIndex((header) => header.textContent === 'On the way');
    expect(screen.getAllByRole('columnheader')[column]).toHaveAttribute('title', 'Still to come on purchase orders of the last 90 days');
    const onTheWay = (name: RegExp) => within(screen.getByRole('row', { name })).getAllByRole('cell')[column];
    expect(onTheWay(/SUGAR-1/)).toHaveTextContent('1,200');
    expect(within(onTheWay(/SUGAR-1/)).getByText('200 on a draft order')).toBeInTheDocument();
    expect(within(onTheWay(/SUGAR-1/)).getByText('40 asked for')).toBeInTheDocument();
    expect(onTheWay(/SALT-1/).textContent).toBe('0');
  });

  it('leaves the column without a figure when the server does not say it', () => {
    page();
    const column = screen.getAllByRole('columnheader').findIndex((header) => header.textContent === 'On the way');
    expect(within(screen.getByRole('row', { name: /SUGAR-1/ })).getAllByRole('cell')[column].textContent).toBe('—');
  });

  it('explains how an order quantity is worked out', () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Show how the order quantity for SUGAR-1 is worked out' }));
    // The sentence comes from the server, which states the same sum it calculates (lead + safety + target).
    expect(screen.getByText(/= 40 days × 100\/day = 4000 qty\. Minus current \(500\) = 3500/)).toBeInTheDocument();
    expect(screen.getByText(/a safety margin \(3 days\) and 30 days of sales/)).toBeInTheDocument();
    expect(screen.getByText('Sales in the period (30 days)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide how the order quantity for SUGAR-1 is worked out' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows the working when the product’s row is clicked, and the chevron still toggles once', () => {
    page();
    fireEvent.click(within(screen.getByRole('row', { name: /SUGAR-1/ })).getByText('Sugar 1kg'));
    const toggle = screen.getByRole('button', { name: 'Hide how the order quantity for SUGAR-1 is worked out' });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('labels the sales window with the picked period', () => {
    reportHooks.useReorderIntelligence.mockImplementation(() => loadedQuery({
      ...REORDER,
      items: REORDER.items.map((item) => ({ ...item, calculation: { ...item.calculation, periodDays: 7 } })),
    }));
    page();
    expect(within(screen.getByRole('row', { name: /SUGAR-1/ })).getByText('3000 in 7 days')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show how the order quantity for SUGAR-1 is worked out' }));
    expect(screen.getByText('3000 ÷ 7')).toBeInTheDocument();
  });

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
