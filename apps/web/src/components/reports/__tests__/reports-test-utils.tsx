/**
 * Shared set-up for the report screen tests (one file per report tab).
 *
 * vi.mock calls stay in each test file (a vi.mock here would only apply when this file happens to be
 * imported first). Each file points its mocks at the module factories below:
 *
 *   vi.mock('@/hooks/use-reports', async () => (await import('./reports-test-utils')).reportHooksModule());
 *
 * The factory's dynamic import and the test file's static import share one module instance, so the
 * vi.fn()s in `reportHooks` are the ones the page calls. Never import ReportsPage here: the page imports
 * the mocked hooks, and this file is loaded from inside their factory.
 */
import type { ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';

type Fn = ReturnType<typeof vi.fn>;

/** What a react-query hook returns, as far as the report screens read it. */
export type QueryState = {
  data: unknown;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: Fn;
  isPlaceholderData: boolean;
  isFetching: boolean;
};

/** A query that has not started (or is disabled): no data, not loading, no error. */
export function idleQuery(): QueryState {
  return { data: undefined, isLoading: false, isError: false, error: null, refetch: vi.fn(), isPlaceholderData: false, isFetching: false };
}

export function loadedQuery(data: unknown): QueryState {
  return { ...idleQuery(), data };
}

export function loadingQuery(): QueryState {
  return { ...idleQuery(), isLoading: true, isFetching: true };
}

export function failedQuery(message = 'Server down'): QueryState {
  return { ...idleQuery(), isError: true, error: new Error(message) };
}

const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(async () => undefined), isPending: false });

/** Idle versions of every hook and helper `@/hooks/use-reports` exports. */
function idleImplementations(): Record<string, (...args: unknown[]) => unknown> {
  return {
    useInventoryReport: () => idleQuery(),
    useLowStockReport: () => idleQuery(),
    useFastMovingReport: () => idleQuery(),
    useGrRegister: () => idleQuery(),
    useGiRegister: () => idleQuery(),
    useStockLedger: () => idleQuery(),
    useShopSummary: () => idleQuery(),
    useReportsOverview: () => idleQuery(),
    usePoSummary: () => idleQuery(),
    useSalesSummary: () => idleQuery(),
    useExecutiveSummary: () => idleQuery(),
    useInventoryAging: () => idleQuery(),
    useRfqSummary: () => idleQuery(),
    useActionCenter: () => idleQuery(),
    useDeadStockReport: () => idleQuery(),
    useReorderIntelligence: () => idleQuery(),
    useProductProfitability: () => idleQuery(),
    useCustomerAging: () => idleQuery(),
    useSavedFilters: () => ({ ...idleQuery(), data: [] }),
    useCreateSavedFilter: () => mutation(),
    useDeleteSavedFilter: () => mutation(),
    fetchRegisterForExport: async () => [],
    downloadOrderReport: async () => ({ truncated: false }),
  };
}

export const reportHooks = Object.fromEntries(Object.keys(idleImplementations()).map((name) => [name, vi.fn()])) as Record<
  keyof ReturnType<typeof idleImplementations>,
  Fn
>;

/** Puts every hook back to idle; call in beforeEach (mockReset drops the last test's return values). */
export function resetReportHooks() {
  const idle = idleImplementations();
  for (const [name, fn] of Object.entries(reportHooks)) {
    fn.mockReset();
    fn.mockImplementation(idle[name]);
  }
}

/** The module `@/hooks/use-reports` is replaced with. */
export function reportHooksModule() {
  return {
    ...reportHooks,
    reportKeys: {
      all: ['reports'],
      savedFilters: (reportType?: string) => ['reports', 'saved-filters', reportType],
    },
  };
}

/** The filters a hook was last called with. */
export function lastFilters(hook: Fn): Record<string, unknown> {
  const calls = hook.mock.calls;
  if (calls.length === 0) throw new Error('The report hook was never called');
  return calls[calls.length - 1][0] as Record<string, unknown>;
}

// ── Common page mocks ──────────────────────────────────────────────────────

export const SHOPS = [
  { id: 'shop-1', shopName: 'Main store' },
  { id: 'shop-2', shopName: 'Airport kiosk' },
];

export const CATEGORIES = [
  { id: 'cat-1', name: 'Grocery' },
  { id: 'cat-2', name: 'Hardware' },
];

export const PRODUCTS = [
  { id: 'prod-1', productCode: 'SUGAR-1', description: 'Sugar 1kg' },
  { id: 'prod-2', productCode: 'RICE-5', description: 'Rice 5kg' },
];

export const shopsModule = () => ({ useShops: () => ({ data: SHOPS, isLoading: false }) });
export const categoriesModule = () => ({ useProductCategories: () => ({ categories: CATEGORIES, isLoading: false }) });
export const productsModule = () => ({ useProducts: () => ({ data: { items: PRODUCTS }, isLoading: false }) });
export const breadcrumbsModule = () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) });
export const appLayoutModule = () => ({ AppLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> });

/** Which modules are switched on; every module is usable unless a test turns one off. */
export const moduleState: { off: string[] } = { off: [] };
export const moduleConfigModule = () => ({
  useModuleUsable: () => (key: string) => !moduleState.off.includes(key),
  useCustomModuleLabel: () => () => undefined,
});

/** The signed-in user: an admin with report:view and report:export by default. */
export const authState: { role: string; permissions: string[]; shopId: string | null } = {
  role: 'ADMIN',
  permissions: ['report:view', 'report:export'],
  shopId: 'shop-1',
};
export const authStoreModule = () => ({
  useAuthStore: (selector: (state: { user: unknown }) => unknown) =>
    selector({ user: { id: 'u-1', role: authState.role, companyId: 'co-1', shopId: authState.shopId, permissions: authState.permissions } }),
});

/** Resets the shared state above and installs the DOM pieces Radix Select needs in jsdom. */
export function resetReportTestState() {
  resetReportHooks();
  moduleState.off = [];
  authState.role = 'ADMIN';
  authState.permissions = ['report:view', 'report:export'];
  authState.shopId = 'shop-1';
  installDomShims();
}

export function installDomShims() {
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
}

/** Renders a page inside a query client and a router, at the given address. */
export function renderWithProviders(ui: ReactNode, path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Renders the Reports page (passed in, see the note at the top) on one report: /reports?tab=<tab>. */
export function renderReportTab(page: ReactNode, tab: string, query = '') {
  return renderWithProviders(page, `/reports?tab=${tab}${query ? `&${query}` : ''}`);
}

/** Opens a Radix Select by its accessible name and picks an option. */
export async function pickSelectOption(selectName: string | RegExp, optionName: string | RegExp) {
  fireEvent.pointerDown(screen.getByRole('combobox', { name: selectName }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('option', { name: optionName }));
}

/** Opens a column filter (the funnel button, e.g. "BUCKET") and picks one of its choices. */
export function pickColumnFilter(trigger: string, choice: string) {
  fireEvent.click(screen.getByRole('button', { name: trigger }));
  const panel = screen.getByRole('dialog');
  const option = Array.from(panel.querySelectorAll('button')).find((b) => b.textContent === choice);
  if (!option) throw new Error(`No "${choice}" in the ${trigger} filter`);
  fireEvent.click(option);
}
