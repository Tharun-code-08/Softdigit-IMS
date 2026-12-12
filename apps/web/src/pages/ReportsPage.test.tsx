import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { MeConfig } from '@/api/me-config';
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
// What the Reports home reads for reports that live in other apps: the published configuration
// (null until it has loaded) and where the books stand.
let meConfig: MeConfig | null = null;
let books: 'NOT_SET_UP' | 'ACTIVE' = 'NOT_SET_UP';
vi.mock('@/store/authStore', () => ({
  useAuthStore: (selector: (state: { user: unknown; meConfig: unknown }) => unknown) =>
    selector({ user: { id: 'u', role, companyId: 'co', shopId: userShopId, permissions }, meConfig: meConfig ? { userId: 'u', etag: null, data: meConfig } : null }),
}));
vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useAccountingStatus: () => ({ data: { books } }),
}));

/** A published configuration: `on` usable, `off` switched off by the company, `plan` left out by the plan. Modules not named are on. */
function configWith(states: Record<string, 'on' | 'off' | 'plan'>): MeConfig {
  const modules: MeConfig['modules'] = {};
  for (const [key, state] of Object.entries(states)) {
    modules[key] = { usable: state === 'on', blockedBy: state === 'on' ? null : state === 'plan' ? 'plan' : 'config', label: key, config: { mandatoryFields: [], hiddenFields: [] } };
  }
  return { version: 1, modules, sidebar: [], preferences: {} };
}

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
  meConfig = null;
  books = 'NOT_SET_UP';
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
    // Until the configuration has loaded, the books' reports stay out (Accounting is off unless a company switches it on).
    expect(screen.queryByRole('heading', { name: 'Accounts' })).not.toBeInTheDocument();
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

  describe('reports that live in other apps', () => {
    const pageCards = () => [...document.querySelectorAll('[data-report-page]')].map((el) => el.getAttribute('data-report-page'));
    const card = (id: string) => document.querySelector<HTMLAnchorElement>(`[data-report-page="${id}"]`);
    const HERE = ['enterprise-reports', 'customer-aging', 'statements'];
    const ACCOUNTS = ['profit-and-loss', 'balance-sheet', 'trial-balance', 'cash-flow', 'general-ledger', 'party-ledger', 'party-balances', 'analysis', 'budget-variance', 'custom-statements', 'group-reports', 'bank-clearance', 'it-depreciation'];
    const GST = ['gst-registers', 'gstr2b'];
    const TDS = ['tds-report', 'tds-26q'];

    it('lists the books’ reports under Accounts and the returns under Tax, each opening its own page', () => {
      meConfig = configWith({ accounting: 'on', compliance: 'on' });
      books = 'ACTIVE';
      renderAt('/reports');
      for (const area of ['Overview', 'Sales', 'Stock', 'Buying', 'Accounts', 'Tax']) expect(screen.getByRole('heading', { name: area })).toBeInTheDocument();
      expect(pageCards()).toEqual([...HERE, ...ACCOUNTS, ...GST, ...TDS]);
      expect(card('profit-and-loss')).toHaveAttribute('href', '/accounting/reports/profit-and-loss');
      expect(card('profit-and-loss')).toHaveTextContent('Opens in Accounting');
      expect(card('it-depreciation')).toHaveAttribute('href', '/accounting/reports/income-tax-depreciation');
      expect(card('statements')).toHaveAttribute('href', '/statements');
      expect(card('gst-registers')).toHaveAttribute('href', '/compliance/gst/registers');
      expect(card('tds-26q')).toHaveAttribute('href', '/compliance/tds/26q');
      expect(card('tds-26q')).toHaveTextContent('Opens in Compliance');
      // A page of the Reports app itself names no other app.
      expect(card('enterprise-reports')).not.toHaveTextContent('Opens in');
      // A card loads nothing: its page fetches its own figures.
      expect(poArgs).not.toHaveBeenCalled();
    });

    it('leaves out the reports this workspace cannot open', () => {
      // Accounting on, books not set up yet: nothing in the books to report on.
      meConfig = configWith({ accounting: 'on', compliance: 'on' });
      const first = renderAt('/reports');
      expect(screen.queryByRole('heading', { name: 'Accounts' })).not.toBeInTheDocument();
      expect(pageCards()).toEqual([...HERE, ...GST, ...TDS]);
      first.unmount();

      // Accounting switched off: TDS reads the books, so its reports go too. GST stays.
      meConfig = configWith({ accounting: 'off', compliance: 'on' });
      const second = renderAt('/reports');
      expect(pageCards()).toEqual([...HERE, ...GST]);
      second.unmount();

      // GST & TDS switched off: no Tax area at all, books or not.
      meConfig = configWith({ accounting: 'on', compliance: 'off' });
      books = 'ACTIVE';
      renderAt('/reports');
      expect(screen.queryByRole('heading', { name: 'Tax' })).not.toBeInTheDocument();
      expect(pageCards()).toEqual([...HERE, ...ACCOUNTS]);
    });

    it('shows a report the plan leaves out with a lock; it still opens its page, which offers the upgrade', () => {
      meConfig = configWith({ accounting: 'plan', compliance: 'on' });
      renderAt('/reports');
      // The books' reports are listed too, locked, though such a plan can never set up the books.
      expect(pageCards()).toEqual([...HERE, ...ACCOUNTS, ...GST, ...TDS]);
      for (const id of [...ACCOUNTS, ...TDS]) {
        expect(card(id)).toHaveTextContent('Not in your plan');
        expect(card(id)).toHaveAttribute('title', 'Not in your plan');
      }
      expect(card('tds-report')).toHaveAttribute('href', '/compliance/tds/report');
      for (const id of GST) expect(card(id)).not.toHaveTextContent('Not in your plan');
    });

    it('finds them by the words people use, by area and by app', () => {
      meConfig = configWith({ accounting: 'on', compliance: 'on' });
      books = 'ACTIVE';
      renderAt('/reports');
      const search = (value: string) => fireEvent.change(screen.getByRole('searchbox', { name: 'Search reports' }), { target: { value } });
      search('P&L');
      expect(pageCards()).toEqual(['profit-and-loss']);
      expect(screen.queryByRole('button', { name: /Low stock/ })).not.toBeInTheDocument();
      search('26q compliance');
      expect(pageCards()).toEqual(['tds-26q']);
      search('tax');
      expect(pageCards()).toEqual(['it-depreciation', ...GST, ...TDS]);
      search('');
      expect(pageCards()).toEqual([...HERE, ...ACCOUNTS, ...GST, ...TDS]);
    });

    it('offers only this page’s own reports under Switch report', async () => {
      meConfig = configWith({ accounting: 'on', compliance: 'on' });
      books = 'ACTIVE';
      renderAt('/reports?tab=low-stock');
      fireEvent.pointerDown(screen.getByRole('combobox', { name: 'Switch report' }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
      const list = await screen.findByRole('listbox');
      expect(within(list).getByRole('option', { name: 'Purchase orders' })).toBeInTheDocument();
      // The areas are the groups of the list ("Sales" is also the name of a report in it).
      for (const area of ['Overview', 'Sales', 'Stock', 'Buying']) expect(within(list).getByRole('group', { name: area })).toBeInTheDocument();
      for (const area of ['Accounts', 'Tax']) expect(within(list).queryByRole('group', { name: area })).not.toBeInTheDocument();
    });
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
