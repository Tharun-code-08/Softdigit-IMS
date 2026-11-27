import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { MeConfig } from '@/api/me-config';
import { MODULE_BY_SEGMENT_VALUES } from '@/lib/module-routes';
import { useLauncherStore } from '@/lib/apps/launcher-store';
import { Sidebar } from './Sidebar';
import { ApplicationLauncher } from './ApplicationLauncher';
import { ModuleNavigation } from './ModuleNavigation';
import { ToolsPage } from '@/pages/ToolsPage';

const state = { config: null as MeConfig | null, role: 'OWNER', permissions: [] as string[] };

function config(usable: string[]): MeConfig {
  // Every module, as a real /me/config sends.
  const modules: MeConfig['modules'] = {};
  for (const key of MODULE_BY_SEGMENT_VALUES) modules[key] = { usable: usable.includes(key), blockedBy: usable.includes(key) ? null : 'config', label: key, config: { mandatoryFields: [], hiddenFields: [] } };
  return { version: 1, modules, sidebar: [], preferences: {} };
}

vi.mock('@/hooks/use-me-config', () => ({ useMeConfig: () => state.config }));
vi.mock('@/hooks/accounting/use-accounting-status', () => ({ useAccountingStatus: () => ({ data: { books: 'NOT_SET_UP' } }) }));
vi.mock('@/store/authStore', () => ({
  useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u', name: 'Owner One', role: state.role, permissions: state.permissions }, clear: vi.fn() }),
}));
vi.mock('@/lib/route-preload', () => ({ preloadRoute: vi.fn() }));
vi.mock('@/lib/nav-analytics', () => ({ trackNavOpen: vi.fn() }));
vi.mock('@/components/ProfileMenuLinks', () => ({ ProfileMenuLinks: () => null }));
vi.mock('@/components/BrandLogo', () => ({ BrandLogo: () => null }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

const renderAt = (url: string, ui: React.ReactNode = <Sidebar collapsed={false} onCollapsedChange={vi.fn()} />) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <Routes><Route path="*" element={<>{ui}<Where /></>} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

const mainNav = () => screen.getByRole('navigation', { name: 'Main navigation' });
const navLabels = () => within(mainNav()).getAllByRole('link').map((b) => b.textContent);
const activeLabel = () => within(mainNav()).queryAllByRole('link').find((b) => b.getAttribute('aria-current') === 'page')?.textContent ?? null;
const appNav = (title: string) => screen.getByRole('navigation', { name: `${title} navigation` });
const appNavLabels = (title: string) => within(appNav(title)).getAllByRole('link').map((b) => b.textContent);
const appNavActive = (title: string) => within(appNav(title)).queryAllByRole('link').find((b) => b.getAttribute('aria-current') === 'page')?.textContent ?? null;

describe('simple sidebar', () => {
  beforeEach(() => {
    sessionStorage.clear();
    state.role = 'OWNER';
    state.permissions = [];
    state.config = config(MODULE_BY_SEGMENT_VALUES);
    useLauncherStore.setState({ open: false });
  });

  it('shows the eight fixed entries in order, then Help and Settings', () => {
    renderAt('/dashboard');
    expect(navLabels()).toEqual(['Home', 'Products', 'Stock', 'Buying', 'Selling', 'People', 'Reports', 'More tools']);
    expect(screen.getByRole('link', { name: 'Help' })).toHaveAttribute('href', '/help');
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
    expect(screen.getByRole('button', { name: 'Open account menu' })).toBeInTheDocument();
  });

  it.each([
    ['Home', '/dashboard'],
    ['Products', '/products'],
    ['Stock', '/warehouse'],
    ['Buying', '/tools?section=buying'],
    ['Selling', '/tools?section=selling'],
    ['People', '/tools?section=people'],
    ['Reports', '/reports'],
    ['More tools', '/tools'],
  ])('%s opens %s directly', (label, path) => {
    renderAt('/settings');
    fireEvent.click(within(mainNav()).getByRole('link', { name: label }));
    expect(screen.getByTestId('where')).toHaveTextContent(path);
  });

  it.each([
    ['/dashboard', 'Home'],
    ['/products', 'Products'],
    ['/products/new', 'Products'],
    ['/warehouse', 'Stock'],
    ['/goods-issues', 'Stock'],
    ['/goods-issues/new', 'Stock'],
    ['/stock-transfers', 'Stock'],
    ['/storage-locations', 'Stock'],
    ['/barcode-print', 'Stock'],
    ['/goods-receipts', 'Stock'],
    ['/goods-receipts/new', 'Stock'],
    ['/purchase-orders', 'Buying'],
    ['/supplier-bills', 'Buying'],
    ['/pos', 'Selling'],
    ['/invoices', 'Selling'],
    ['/eway-bills', 'Selling'],
    ['/customers', 'People'],
    ['/suppliers', 'People'],
    ['/reports', 'Reports'],
    ['/reports/enterprise', 'Reports'],
    ['/tools', 'More tools'],
    ['/tools?section=buying', 'Buying'],
  ])('marks the entry for %s as %s', (url, label) => {
    renderAt(url);
    expect(activeLabel()).toBe(label);
  });

  it('marks nothing on Settings and Help, which have their own footer entries', () => {
    renderAt('/settings');
    expect(activeLabel()).toBeNull();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveClass('active');
  });

  it('leaves out entries the user cannot open', () => {
    state.role = 'SALES';
    state.permissions = ['shop:read'];
    state.config = config(['sales', 'invoices', 'payments', 'customers']);
    renderAt('/sales');
    expect(navLabels()).toEqual(['Selling', 'People', 'More tools']);
  });

  it('shows one labelled icon per entry when collapsed', () => {
    renderAt('/products', <Sidebar collapsed onCollapsedChange={vi.fn()} />);
    expect(within(mainNav()).getAllByRole('link').map((b) => b.getAttribute('aria-label'))).toEqual(['Home', 'Products', 'Stock', 'Buying', 'Selling', 'People', 'Reports', 'More tools']);
  });

  it('collapses from the « button and expands again from the logo', () => {
    const onCollapsedChange = vi.fn();
    const { unmount } = renderAt('/products', <Sidebar collapsed={false} onCollapsedChange={onCollapsedChange} />);
    expect(screen.queryByRole('button', { name: 'Expand sidebar' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(onCollapsedChange).toHaveBeenLastCalledWith(true);
    unmount();

    renderAt('/products', <Sidebar collapsed onCollapsedChange={onCollapsedChange} />);
    expect(screen.queryByRole('button', { name: 'Collapse sidebar' })).not.toBeInTheDocument();
    // The logo flips to » on hover or focus; clicking it expands the sidebar.
    const expand = screen.getByRole('button', { name: 'Expand sidebar' });
    expect(expand).toHaveAttribute('title', 'Expand sidebar');
    fireEvent.click(expand);
    expect(onCollapsedChange).toHaveBeenLastCalledWith(false);
  });
});

describe('section tabs', () => {
  beforeEach(() => {
    state.role = 'OWNER';
    state.permissions = [];
    state.config = config(MODULE_BY_SEGMENT_VALUES);
  });

  const tabLinks = (name: string) => within(screen.getByRole('navigation', { name })).getAllByRole('link').map((l) => l.textContent);

  it('shows no tabs on Products: no stock operations inside Products', () => {
    renderAt('/products', <ModuleNavigation />);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('shows no tabs on Home', () => {
    renderAt('/dashboard', <ModuleNavigation />);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('shows the Stock pages on stock pages, Receive stock included, without Products', () => {
    renderAt('/goods-issues', <ModuleNavigation />);
    const tabs = tabLinks('Stock navigation');
    expect(tabs).toEqual(['Stock overview', 'Receive stock', 'Send stock', 'Move stock', 'Storage areas', 'Print labels', 'Stock counts']);
    expect(within(screen.getByRole('navigation', { name: 'Stock navigation' })).getByRole('link', { name: 'Send stock' })).toHaveClass('module-active');
  });

  it('shows the Stock pages on Receive stock, and Buying no longer lists it', () => {
    renderAt('/goods-receipts/new', <ModuleNavigation />);
    expect(tabLinks('Stock navigation')).toEqual(['Stock overview', 'Receive stock', 'Send stock', 'Move stock', 'Storage areas', 'Print labels', 'Stock counts']);
    const nav = within(screen.getByRole('navigation', { name: 'Stock navigation' }));
    expect(nav.getByRole('link', { name: 'Receive stock' })).toHaveClass('module-active');
    expect(nav.getByRole('link', { name: 'Receive stock' })).toHaveAttribute('href', '/goods-receipts');
  });

  it('shows the Selling pages on a selling page', () => {
    renderAt('/payments', <ModuleNavigation />);
    expect(tabLinks('Selling navigation')).toEqual(['Selling', 'Point of sale', 'Pricing', 'Sales', 'Quotations', 'Invoices', 'Payments', 'E-Way Bills', 'Returns & refunds', 'Store closing']);
  });

  it('shows People with Users and roles for org admins', () => {
    renderAt('/customers', <ModuleNavigation />);
    expect(tabLinks('People navigation')).toEqual(['People', 'Customers', 'Customer groups', 'Suppliers', 'Users and roles']);
  });

  it('keeps app section tabs on Accounting pages outside the groups', () => {
    renderAt('/accounting/fiscal-years', <ModuleNavigation />);
    const nav = within(screen.getByRole('navigation', { name: 'Setup navigation' }));
    expect(nav.getByRole('link', { name: 'Fiscal years' })).toHaveClass('module-active');
  });
});

describe('group landing pages', () => {
  beforeEach(() => {
    state.role = 'OWNER';
    state.permissions = [];
    state.config = config(MODULE_BY_SEGMENT_VALUES);
  });

  it('lists every Buying task with its direct link', () => {
    renderAt('/tools?section=buying', <ToolsPage />);
    expect(screen.getByRole('heading', { name: 'Buying' })).toBeInTheDocument();
    const link = (name: string) => screen.getByRole('link', { name: new RegExp(`^${name}`) });
    expect(screen.queryByRole('link', { name: /^Receive stock/ })).not.toBeInTheDocument();
    expect(link('Purchase orders')).toHaveAttribute('href', '/purchase-orders');
    expect(link('Pay suppliers')).toHaveAttribute('href', '/supplier-payments');
    expect(screen.getByRole('link', { name: 'See all tools' })).toHaveAttribute('href', '/tools');
  });

  it('opens Send stock and Move stock from the Stock group', () => {
    renderAt('/tools?section=stock', <ToolsPage />);
    fireEvent.click(screen.getByRole('link', { name: /^Send stock/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/goods-issues');
  });

  it('filters tasks by the search box', () => {
    renderAt('/tools?section=selling', <ToolsPage />);
    fireEvent.change(screen.getByPlaceholderText(/Find a task/), { target: { value: 'e-way' } });
    expect(screen.getAllByRole('link').filter((l) => l.classList.contains('tool-link')).map((l) => l.querySelector('strong')?.textContent)).toEqual(['E-Way Bills']);
  });
});

describe('app sidebars', () => {
  beforeEach(() => {
    sessionStorage.clear();
    state.role = 'OWNER';
    state.permissions = [];
    state.config = config(MODULE_BY_SEGMENT_VALUES);
    useLauncherStore.setState({ open: false });
  });

  const withLauncher = <><ApplicationLauncher /><Sidebar collapsed={false} onCollapsedChange={vi.fn()} /></>;
  const pick = (app: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Open application launcher' }));
    fireEvent.click(within(screen.getByTestId('app-launcher')).getByText(app));
  };

  it('shows an Accounting page with the Accounting sections, not the Inventory entries', () => {
    renderAt('/accounting');
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument();
    expect(appNavLabels('Accounting')).toEqual(['Overview', 'Receivables', 'Payables', 'Setup']);
    expect(appNavActive('Accounting')).toBe('Overview');
    expect(screen.getByTestId('sidebar-app-switch')).toHaveTextContent('Accounting');
  });

  it('switches the sidebar to the app picked in the launcher', () => {
    renderAt('/dashboard', withLauncher);
    expect(navLabels()).toContain('Stock');
    pick('Compliance');
    expect(screen.getByTestId('where')).toHaveTextContent('/compliance');
    expect(appNavLabels('Compliance')).toContain('GST');
    pick('Inventory');
    expect(navLabels()).toEqual(['Home', 'Products', 'Stock', 'Buying', 'Selling', 'People', 'Reports', 'More tools']);
  });

  it('keeps the picked app on a page two apps share: Invoices stays under Accounting when opened from it', () => {
    renderAt('/dashboard', withLauncher);
    pick('Accounting');
    fireEvent.click(within(appNav('Accounting')).getByRole('link', { name: 'Receivables' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/invoices');
    expect(appNavActive('Accounting')).toBe('Receivables');
  });

  it("keeps Invoices under Inventory's Selling in a new tab", () => {
    renderAt('/invoices');
    expect(activeLabel()).toBe('Selling');
  });

  it('keeps the sidebar on Settings and Help, which belong to no app', () => {
    renderAt('/dashboard', withLauncher);
    pick('Accounting');
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
    expect(appNavLabels('Accounting')).toContain('Receivables');
  });
});

describe('application launcher', () => {
  beforeEach(() => {
    sessionStorage.clear();
    state.role = 'OWNER';
    state.permissions = [];
    state.config = config(['dashboard', 'products', 'warehouse', 'customers', 'invoices', 'payments', 'supplier-bills', 'eway-bills', 'settings', 'reports', 'sales']);
    useLauncherStore.setState({ open: false });
  });

  it('opens from the header with one tile per app and the current one marked', () => {
    renderAt('/accounting', <ApplicationLauncher />);
    fireEvent.click(screen.getByRole('button', { name: 'Open application launcher' }));
    const tiles = within(screen.getByTestId('app-launcher')).getAllByRole('button');
    expect(tiles.map((t) => t.querySelector('strong')?.textContent)).toEqual(['Inventory', 'Accounting', 'Compliance', 'Admin']);
    expect(tiles[1]).toHaveAttribute('aria-current', 'true');
  });

  it('keeps Admin out of the launcher for users who are not org admins', () => {
    state.role = 'SALES';
    renderAt('/sales', <ApplicationLauncher />);
    fireEvent.click(screen.getByRole('button', { name: 'Open application launcher' }));
    expect(within(screen.getByTestId('app-launcher')).getAllByRole('button').map((t) => t.querySelector('strong')?.textContent)).not.toContain('Admin');
  });
});
