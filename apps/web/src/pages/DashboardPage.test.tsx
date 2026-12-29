import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { DashboardPage } from './DashboardPage';
import { dashboardQuickActions } from '@/components/dashboard/DashboardQuickActions';
import { dashboardPeriodRange, periodKpiLabel } from '@/components/dashboard/dashboard-period';
import { localDateString } from '@/lib/local-date';

const apiGet = vi.fn();
vi.mock('@/api/client', () => ({ api: { get: (...args: unknown[]) => apiGet(...args) } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('@/features/onboarding/OnboardingBanner', () => ({ OnboardingBanner: () => null }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [] }) }));
vi.mock('@/hooks/use-dashboard-layout', () => ({ useDashboardLayout: () => ({ isLoading: false, widgets: [] }) }));

let usableModules: (keyOrPath: string) => boolean = () => true;
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => usableModules, useCustomModuleLabel: () => () => undefined }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));

const authUser = { id: 'u-1', name: 'Asha', role: 'ADMIN', companyId: 'co-1', shopId: null, permissions: ['report:view'] };
vi.mock('@/store/authStore', () => ({
  useAuthStore: (selector: (state: { user: typeof authUser }) => unknown) => selector({ user: authUser }),
}));

const SUMMARY = {
  totalProducts: 42,
  totalStockValue: 2500.5,
  lowStockCount: 3,
  lowStockCriticalCount: 2,
  lowStockWarningCount: 1,
  outOfStockCount: 2,
  baseCurrency: 'INR',
  period: { from: '2026-11-20', to: '2026-11-20', salesTotal: 1180, salesCount: 1, salesReturns: 118, purchasesTotal: 5000, purchasesCount: 2 },
  recentTransactions: 5,
  recentStockMovements: [
    { id: 'sl-1', date: '2026-11-19T00:00:00.000Z', type: 'GOODS_ISSUE', reference: 'GI-7', productCode: 'SKU-1', description: 'Widget', shopName: 'Main store', inQty: 0, outQty: 4.5 },
  ],
  recentSales: [
    { id: 'inv-1', invoiceNumber: 'INV-1', invoiceDate: '2026-11-20T00:00:00.000Z', customer: 'Ravi Stores', totalValue: 1180, currency: 'INR', status: 'ISSUED' },
  ],
  monthlyMovement: [],
  categoryBreakdown: [],
  recentGoodsReceipts: [],
  recentGoodsIssues: [],
  lowStockProducts: [],
  topProducts: [],
  kpiContext: { productsAddedThisMonth: 0, stockValueAvgPerProduct: 59.54, transactionsPriorPeriod: 5, pendingPurchaseOrders: 4, pendingSalesOrders: 1 },
};

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="location">{location.pathname + location.search}</p>;
}

function renderDashboard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const summaryCalls = () => apiGet.mock.calls.filter(([url]) => url === '/dashboard/summary');

beforeEach(() => {
  usableModules = () => true;
  apiGet.mockReset();
  apiGet.mockImplementation((url: string) =>
    url === '/dashboard/summary' ? Promise.resolve({ data: { data: SUMMARY } }) : Promise.resolve({ data: { data: [] } }),
  );
  // Reduced motion: KPI numbers render at their final value instead of counting up.
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      onchange: null,
      dispatchEvent: () => false,
    }),
  });
});

afterEach(() => vi.clearAllMocks());

describe('DashboardPage KPIs', () => {
  it('opens a recent sale from anywhere on its row', async () => {
    renderDashboard();
    const cell = await screen.findByRole('cell', { name: 'Ravi Stores' });
    fireEvent.click(cell);
    expect(screen.getByTestId('location')).toHaveTextContent('/invoices/inv-1');
  });

  it('renders every KPI from the dashboard API response for today', async () => {
    renderDashboard();

    const activity = await screen.findByLabelText('Activity · Today');
    // The stock-position row (products, inventory value, low stock, out of stock) is not on the dashboard.
    expect(screen.queryByLabelText('Stock position')).not.toBeInTheDocument();
    for (const name of [/^Total Products/, /^Inventory Value/, /^Low Stock Alerts/, /^Out of Stock/]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(await within(activity).findByRole('button', { name: /^Today's sales: ₹1,180\.00 from 1 invoices/ })).toBeInTheDocument();
    expect(within(activity).getByRole('button', { name: /^Today's purchases: ₹5,000\.00 from 2 purchase orders/ })).toBeInTheDocument();
    expect(within(activity).getByRole('button', { name: /^Pending Purchase Orders: 4\./ })).toBeInTheDocument();
    expect(screen.getByText(/1 invoice · ₹118\.00 returned/)).toBeInTheDocument();

    // The period is the user's own calendar day, sent explicitly.
    const today = localDateString();
    expect(summaryCalls()[0]?.[1]).toEqual({ params: { date_from: today, date_to: today } });
  });

  it('lists recent sales and recent stock movements from the API', async () => {
    renderDashboard();
    const sales = await screen.findByRole('table', { name: 'Recent sales' });
    expect(within(sales).getByText('INV-1')).toBeInTheDocument();
    expect(within(sales).getByText('Ravi Stores')).toBeInTheDocument();
    const moves = screen.getByRole('table', { name: 'Recent stock movements' });
    expect(within(moves).getByText('Issued')).toBeInTheDocument();
    expect(within(moves).getByText('GI-7')).toBeInTheDocument();
    expect(within(moves).getByText('4.5')).toBeInTheDocument();
  });

  it('leaves recent receipts, recent issues, top products and low stock alerts off Home', async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/dashboard/summary'
        ? Promise.resolve({
            data: {
              data: {
                ...SUMMARY,
                recentGoodsReceipts: [{ id: 'gr-1', grNumber: 'GR-0091', grDate: '2026-11-19T00:00:00.000Z', supplier: 'Acme', totalValue: 500, status: 'POSTED' }],
                recentGoodsIssues: [{ id: 'gi-1', giNumber: 'GI-0092', giDate: '2026-11-19T00:00:00.000Z', issueReason: 'Internal use', status: 'POSTED' }],
                topProducts: [{ id: 'p-1', productCode: 'TOP-01', description: 'Top seller', category: 'General', currentStock: 9, unitCost: 10, stockValue: 90 }],
                lowStockProducts: [{ id: 'p-2', productCode: 'LOW-01', description: 'Running out', category: 'General', currentStock: 1, minStockLevel: 5, shopId: 'shop-1' }],
              },
            },
          })
        : Promise.resolve({ data: { data: [] } }),
    );
    renderDashboard();
    await screen.findByRole('table', { name: 'Recent sales' });
    for (const title of [/Recent Goods Receipts/i, /Recent Goods Issues/i, /Top Products by Stock Value/i, /Low Stock Alerts/i]) {
      expect(screen.queryByText(title)).not.toBeInTheDocument();
    }
    for (const code of ['GR-0091', 'GI-0092', 'TOP-01', 'LOW-01']) expect(screen.queryByText(code)).not.toBeInTheDocument();
  });

  it('shows empty states when the store has no sales or movements yet', async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/dashboard/summary'
        ? Promise.resolve({ data: { data: { ...SUMMARY, recentSales: [], recentStockMovements: [] } } })
        : Promise.resolve({ data: { data: [] } }),
    );
    renderDashboard();
    expect(await screen.findByText('No sales yet')).toBeInTheDocument();
    expect(screen.getByText('No stock movements yet')).toBeInTheDocument();
  });

  it('hides KPI tiles for modules the user cannot open', async () => {
    usableModules = (path) => !path.startsWith('/invoices') && !path.startsWith('/purchase-orders');
    renderDashboard();
    expect(await screen.findByRole('button', { name: /^Recent Transactions: / })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Today's sales/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pending Purchase Orders/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Recent sales' })).not.toBeInTheDocument();
  });
});

describe('DashboardPage error state', () => {
  it('shows the error with Retry, and Retry reloads the real figures', async () => {
    let fail = true;
    apiGet.mockImplementation((url: string) => {
      if (url !== '/dashboard/summary') return Promise.resolve({ data: { data: [] } });
      return fail ? Promise.reject(new Error('Network down')) : Promise.resolve({ data: { data: SUMMARY } });
    });
    renderDashboard();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load dashboard data. Network down');
    expect(screen.queryByRole('button', { name: /^Pending Purchase Orders/ })).not.toBeInTheDocument();

    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: /^Pending Purchase Orders: 4\./ })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(summaryCalls().length).toBe(2);
  });

  it('treats an unrecognised response as an error instead of showing zeros', async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/dashboard/summary' ? Promise.resolve({ data: { data: { unexpected: true } } }) : Promise.resolve({ data: { data: [] } }),
    );
    renderDashboard();
    expect(await screen.findByRole('alert')).toHaveTextContent('The dashboard response was not recognised.');
    expect(screen.queryByRole('button', { name: /^Pending Purchase Orders: 0/ })).not.toBeInTheDocument();
  });
});

describe('DashboardPage quick actions', () => {
  it.each([
    ['Add product', '/products/new'],
    ['Goods Receipt', '/goods-receipts/new'],
    ['Goods Issues', '/goods-issues/new'],
    ['Move stock', '/stock-transfers/new'],
    ['Create sale', '/pos'],
    ['Create purchase order', '/purchase-orders/new'],
    ['Add customer', '/customers/new'],
    ['Add supplier', '/suppliers/new'],
  ])('%s opens %s', async (label, path) => {
    renderDashboard();
    const panel = (await screen.findByRole('heading', { name: 'Keep things moving' })).closest('section')!;
    fireEvent.click(within(panel).getByRole('button', { name: label }));
    expect(await screen.findByTestId('location')).toHaveTextContent(path);
  });

  it('shows only the actions whose module the user may open', async () => {
    usableModules = (path) => !['/suppliers', '/stock-transfers', '/pos'].includes(path.split('?')[0]);
    renderDashboard();
    const panel = (await screen.findByRole('heading', { name: 'Keep things moving' })).closest('section')!;
    expect(within(panel).queryByRole('button', { name: 'Add supplier' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Move stock' })).not.toBeInTheDocument();
    // With the point of sale off, a sale starts as a sales order.
    fireEvent.click(within(panel).getByRole('button', { name: 'Create sales order' }));
    expect(await screen.findByTestId('location')).toHaveTextContent('/sales/new');
  });

  it('lists Create sale and Create purchase order first, then the rest', () => {
    expect(dashboardQuickActions(() => true).map((a) => a.label)).toEqual([
      'Create sale', 'Create purchase order', 'Add product', 'Goods Receipt', 'Goods Issues', 'Move stock', 'Add customer', 'Add supplier',
    ]);
  });

  it('offers no sale action when neither POS nor sales orders are usable', () => {
    const actions = dashboardQuickActions((path) => path !== '/pos' && path !== '/sales');
    expect(actions.map((a) => a.id)).not.toContain('create-sale');
    expect(actions).toHaveLength(7);
  });
});

describe('dashboard period', () => {
  const now = new Date(2026, 10, 20, 0, 30); // 20 Nov 2026, 00:30 local: still the 20th locally.

  it('builds local calendar ranges', () => {
    expect(dashboardPeriodRange('today', now)).toEqual({ dateFrom: '2026-11-20', dateTo: '2026-11-20' });
    expect(dashboardPeriodRange('yesterday', now)).toEqual({ dateFrom: '2026-11-19', dateTo: '2026-11-19' });
    expect(dashboardPeriodRange('7d', now)).toEqual({ dateFrom: '2026-11-14', dateTo: '2026-11-20' });
    expect(dashboardPeriodRange('30d', now)).toEqual({ dateFrom: '2026-10-22', dateTo: '2026-11-20' });
    expect(dashboardPeriodRange('month', now)).toEqual({ dateFrom: '2026-11-01', dateTo: '2026-11-20' });
  });

  it('labels the period KPIs', () => {
    expect(periodKpiLabel('today', 'sales')).toBe("Today's sales");
    expect(periodKpiLabel('7d', 'purchases')).toBe('Purchases · Last 7 days');
  });

  it('refetches the KPIs for the period picked in the filter', async () => {
    // Radix Select relies on pointer-capture and scrolling APIs jsdom lacks.
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      releasePointerCapture: () => undefined,
      scrollIntoView: () => undefined,
    });
    renderDashboard();
    await screen.findByRole('button', { name: /^Pending Purchase Orders: 4\./ });

    fireEvent.pointerDown(screen.getByRole('combobox', { name: 'Sales and purchases period' }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('option', { name: 'Last 7 days' }));

    const { dateFrom, dateTo } = dashboardPeriodRange('7d');
    await waitFor(() =>
      expect(summaryCalls().at(-1)?.[1]).toEqual({ params: { date_from: dateFrom, date_to: dateTo } }),
    );
    expect(await screen.findByLabelText('Activity · Last 7 days')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Sales · Last 7 days: / })).toBeInTheDocument();
  });
});
