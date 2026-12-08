import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ReportsPage } from './ReportsPage';

const lowStockArgs = vi.fn();
const downloadOrderReport = vi.fn(async () => ({ truncated: false }));
const poArgs = vi.fn();
const poRefetch = vi.fn();
let poFails = false;
const reorderProps = vi.fn();
const profitabilityProps = vi.fn();
vi.mock('@/components/reports/ReorderIntelligenceReport', () => ({
  default: (props: unknown) => { reorderProps(props); return <p>Reorder report</p>; },
}));
vi.mock('@/components/reports/ProductProfitabilityReport', () => ({
  default: (props: unknown) => { profitabilityProps(props); return <p>Profitability report</p>; },
}));
const idle = { data: undefined, isLoading: false };
vi.mock('@/hooks/use-reports', () => ({
  reportKeys: { all: ['reports'], savedFilters: (t: string) => ['reports', 'saved', t] },
  useLowStockReport: (filters: unknown) => {
    lowStockArgs(filters);
    return {
      data: {
        rows: [{ id: 'p1', productCode: 'SKU-1', description: 'Widget', category: 'General', currentStock: 0, minStockLevel: 5 }],
        summary: { bands: { 'Out of stock': 7 } },
        pagination: { page: 1, limit: 50, totalCount: 7 },
      },
      isLoading: false,
    };
  },
  usePoSummary: (filters: unknown) => {
    poArgs(filters);
    if (poFails) return { isLoading: false, isError: true, error: new Error('Server down'), data: undefined, refetch: poRefetch };
    return {
      isLoading: false,
      data: {
        kpis: { totalCount: 120, totalValue: 98765 },
        monthly: [{ month: '2026-10', count: 70, totalValue: 50000 }, { month: '2026-11', count: 50, totalValue: 48765 }],
        rows: [{ id: 'po-1', poNumber: 'PO-1', poDate: '2026-11-20', supplier: 'Acme', status: 'CONFIRMED', totalValue: 100 }],
        pagination: { page: (filters as { page?: number }).page ?? 1, limit: 50, totalCount: 120 },
      },
    };
  },
  downloadOrderReport: (...args: unknown[]) => downloadOrderReport(...(args as [])),
  fetchRegisterForExport: vi.fn(async () => []),
  useStockLedger: () => idle,
  useGrRegister: () => idle,
  useGiRegister: () => idle,
  useShopSummary: () => idle,
  useReportsOverview: () => idle,
  useSalesSummary: () => idle,
  useExecutiveSummary: () => idle,
  useInventoryAging: () => idle,
  useRfqSummary: () => idle,
  useSavedFilters: () => ({ data: [] }),
  useCreateSavedFilter: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteSavedFilter: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/use-shops', () => ({
  useShops: () => ({ data: [{ id: 'shop-1', shopName: 'Main store' }, { id: 'shop-2', shopName: 'Airport kiosk' }] }),
}));
vi.mock('@/hooks/use-product-categories', () => ({ useProductCategories: () => ({ categories: [] }) }));
vi.mock('@/hooks/use-products', () => ({ useProducts: () => ({ data: [] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

let accountingOn = false;
// GST registers are a Compliance page: the link to them follows GST & TDS, whatever Accounting says.
let complianceOn = false;
vi.mock('@/hooks/use-module-config', () => ({
  useModuleUsable: () => (key: string) => (key === 'accounting' ? accountingOn : key === 'compliance' ? complianceOn : true),
}));

let permissions: string[] = ['report:view', 'report:export'];
let role = 'ADMIN';
let userShopId: string | null = 'shop-1';
vi.mock('@/store/authStore', () => ({
  useAuthStore: (selector: (state: { user: unknown }) => unknown) =>
    selector({ user: { id: 'u', role, companyId: 'co', shopId: userShopId, permissions } }),
}));

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <ReportsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  accountingOn = false;
  complianceOn = false;
  permissions = ['report:view', 'report:export'];
  role = 'ADMIN';
  userShopId = 'shop-1';
  poFails = false;
  vi.clearAllMocks();
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  });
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

describe('ReportsPage', () => {
  it('shows Export CSV only to users holding report:export', () => {
    const { unmount } = renderAt('/reports?tab=low-stock');
    expect(screen.getByRole('button', { name: /Export CSV/ })).toBeInTheDocument();
    unmount();

    // Owners and admins hold every permission; a viewer role may lack report:export.
    role = 'VIEWER';
    permissions = ['report:view'];
    renderAt('/reports?tab=low-stock');
    expect(screen.getByText('SKU-1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Export CSV/ })).not.toBeInTheDocument();
  });

  it('applies the page-level store filter to tabs without one of their own', async () => {
    renderAt('/reports?tab=purchase-orders');
    expect(poArgs).toHaveBeenLastCalledWith(expect.not.objectContaining({ shopId: expect.anything() }));

    fireEvent.pointerDown(screen.getByRole('combobox', { name: 'Store filter for all reports' }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('option', { name: 'Airport kiosk' }));

    await waitFor(() => expect(poArgs).toHaveBeenLastCalledWith(expect.objectContaining({ shopId: 'shop-2' })));
  });

  it('pages purchase orders on the server instead of stopping at the first 50', async () => {
    renderAt('/reports?tab=purchase-orders');
    expect(poArgs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
    expect(screen.getByText(/Page 1 of 3/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(poArgs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
    expect(screen.getByText(/Page 2 of 3/)).toBeInTheDocument();
  });

  it('starts from the store in the link (dashboard drill-down)', () => {
    renderAt('/reports?tab=low-stock&shopId=shop-1');
    expect(lowStockArgs).toHaveBeenLastCalledWith(expect.objectContaining({ shopId: 'shop-1' }));
  });

  it('opens on a list of reports by area, with related pages linked in their area', () => {
    renderAt('/reports');
    for (const area of ['Overview', 'Sales', 'Stock', 'Buying']) expect(screen.getByRole('heading', { name: area })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Goods receipts/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Customer aging/ })).toHaveAttribute('href', '/aging');
    expect(screen.getByRole('link', { name: /Enterprise reports/ })).toHaveAttribute('href', '/reports/enterprise');
    // No report is loaded until one is picked.
    expect(poArgs).not.toHaveBeenCalled();
  });

  it('opens a report from the list and goes back to it', () => {
    renderAt('/reports');
    fireEvent.click(screen.getByRole('button', { name: /Purchase orders/ }));
    expect(screen.getByRole('heading', { name: 'Purchase orders', level: 1 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All reports' }));
    expect(screen.getByRole('heading', { name: 'Stock' })).toBeInTheDocument();
  });

  it('links goods receipts to the Purchase register for tax on receipts, when GST & TDS is on', () => {
    complianceOn = true;
    renderAt('/reports?tab=gr-register');
    expect(screen.getByRole('link', { name: /Purchase register/ })).toHaveAttribute('href', '/compliance/gst/registers?tab=purchases');
  });

  it('leaves the Purchase register link out while GST & TDS is off, even with the books on', () => {
    accountingOn = true;
    renderAt('/reports?tab=gr-register');
    expect(screen.queryByRole('link', { name: /Purchase register/ })).not.toBeInTheDocument();
  });

  it('finds a report by name or purpose from the search box', () => {
    renderAt('/reports');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search reports' }), { target: { value: 'received' } });
    expect(screen.getByRole('button', { name: /Goods receipts/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Low stock/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search reports' }), { target: { value: 'zzz' } });
    expect(screen.getByText(/No report matches/)).toBeInTheDocument();
  });

  it('says a report failed to load, with Retry, instead of showing no rows', () => {
    poFails = true;
    renderAt('/reports?tab=purchase-orders');
    expect(screen.getByRole('alert')).toHaveTextContent('Server down');
    expect(screen.queryByText(/No purchase orders/)).not.toBeInTheDocument();
    expect(screen.queryByText('Total POs')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(poRefetch).toHaveBeenCalled();
  });

  it('totals every page of purchase orders from the API, not just the rows on screen', () => {
    renderAt('/reports?tab=purchase-orders');
    expect(screen.getByText('Total (all pages)')).toBeInTheDocument();
    expect(screen.queryByText('Total (this page)')).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Total \(all pages\)/ })).toHaveTextContent('98,765');
  });

  it('downloads every purchase order through the API export, with the filters on screen', async () => {
    renderAt('/reports?tab=purchase-orders');
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));
    await waitFor(() => expect(downloadOrderReport).toHaveBeenCalledWith('po', expect.objectContaining({ dateFrom: expect.any(String) }), expect.stringMatching(/^po-report_.*\.csv$/)));
  });

  it('counts low stock bands over every page', () => {
    renderAt('/reports?tab=low-stock');
    expect(screen.getByText(/Severity breakdown · 7 items/)).toBeInTheDocument();
  });

  it('opens reorder intelligence on the user’s own store when none is picked, for the period', () => {
    role = 'STORE_MANAGER';
    renderAt('/reports?tab=reorder-intelligence');
    expect(screen.getByText('Reorder report')).toBeInTheDocument();
    expect(reorderProps).toHaveBeenLastCalledWith(expect.objectContaining({ shopId: 'shop-1', dateFrom: expect.any(String), dateTo: expect.any(String) }));
    // Someone who can see more than one store may switch stores, admin or not.
    expect(screen.getByRole('combobox', { name: 'Store filter for all reports' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Period' })).toBeInTheDocument();
  });

  it('asks for a store for reorder intelligence when the user has none', () => {
    userShopId = null;
    renderAt('/reports?tab=reorder-intelligence');
    expect(screen.getByText(/Pick a store above/)).toBeInTheDocument();
    expect(reorderProps).not.toHaveBeenCalled();
  });

  it('runs profitability over the picked period', () => {
    renderAt('/reports?tab=product-profitability');
    expect(screen.getByRole('combobox', { name: 'Period' })).toBeInTheDocument();
    expect(profitabilityProps).toHaveBeenLastCalledWith(expect.objectContaining({ dateFrom: expect.any(String), dateTo: expect.any(String) }));
  });

  it('titles the open report and offers the period only where it applies', () => {
    const { unmount } = renderAt('/reports?tab=purchase-orders');
    expect(screen.getByRole('heading', { name: 'Purchase orders', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Period' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Switch report' })).toBeInTheDocument();
    unmount();
    renderAt('/reports?tab=low-stock');
    expect(screen.getByRole('heading', { name: 'Low stock', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Period' })).not.toBeInTheDocument();
    expect(screen.getByText(/stock as it stands today/)).toBeInTheDocument();
  });
});
