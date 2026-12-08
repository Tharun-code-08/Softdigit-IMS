import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { MeConfig } from '@/api/me-config';
import { MODULE_BY_SEGMENT_VALUES } from '@/lib/module-routes';
import { useLauncherStore } from '@/lib/apps/launcher-store';
import { useWalkthroughStore } from '@/lib/walkthrough';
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
    expect(navLabels()).toEqual(['Home', 'Products', 'Stock', 'Buying', 'Selling', 'People', 'More tools']);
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
    ['More tools', '/tools'],
  ])('%s opens %s directly', (label, path) => {
    renderAt('/help');
    fireEvent.click(within(mainNav()).getByRole('link', { name: label }));
    expect(screen.getByTestId('where')).toHaveTextContent(path);
  });

  it.each([
    ['/dashboard', 'Home'],
    ['/products', 'Products'],
    ['/products/new', 'Products'],
    ['/warehouse', 'Stock'],
    ['/goods-issues', 'Buying'],
    ['/goods-issues/new', 'Buying'],
    ['/stock-transfers', 'Stock'],
    ['/storage-locations', 'Stock'],
    ['/barcode-print', 'Stock'],
    ['/goods-receipts', 'Buying'],
    ['/goods-receipts/new', 'Buying'],
    ['/purchase-orders', 'Buying'],
    ['/supplier-bills', 'Buying'],
    ['/pos', 'Selling'],
    ['/invoices', 'Selling'],
    ['/eway-bills', 'Selling'],
    ['/customers', 'People'],
    ['/suppliers', 'People'],
    ['/tools', 'More tools'],
    ['/tools?section=buying', 'Buying'],
  ])('marks the entry for %s as %s', (url, label) => {
    renderAt(url);
    expect(activeLabel()).toBe(label);
  });

  it('marks nothing on Help, which has its own footer entry', () => {
    renderAt('/help');
    expect(activeLabel()).toBeNull();
    expect(screen.getByRole('link', { name: 'Help' })).toHaveClass('active');
  });

  describe('app sidebars', () => {
    const appNav = (name: string) => screen.getByRole('navigation', { name: `${name} navigation` });
    const appLabels = (name: string) => within(appNav(name)).getAllByRole('link').map((l) => l.textContent);
    const appActive = (name: string) => within(appNav(name)).queryAllByRole('link').find((l) => l.getAttribute('aria-current') === 'page')?.textContent ?? null;

    it('shows one entry per Accounting section, like the Inventory sidebar', () => {
      renderAt('/accounting');
      expect(screen.queryByRole('navigation', { name: 'Main navigation' })).toBeNull();
      expect(screen.getByTestId('sidebar-app-title')).toHaveTextContent('Accounting');
      expect(appLabels('Accounting')).toEqual(['Home', 'Receivables', 'Payables', 'Setup']);
      expect(appActive('Accounting')).toBe('Home');
      fireEvent.click(within(appNav('Accounting')).getByRole('link', { name: 'Receivables' }));
      expect(screen.getByTestId('where')).toHaveTextContent('/invoices');
    });

    it('opens the app launcher from the app name', () => {
      renderAt('/accounting');
      fireEvent.click(screen.getByTestId('sidebar-app-title'));
      expect(useLauncherStore.getState().open).toBe(true);
    });

    it('shows the Compliance sidebar on its pages', () => {
      renderAt('/compliance/tds/challans');
      expect(appLabels('Compliance')).toEqual(['Home', 'GST', 'TDS', 'E-way bills']);
      expect(appActive('Compliance')).toBe('TDS');
    });

    it('shows the Reports app sidebar on report pages, not the Inventory one', () => {
      renderAt('/reports/enterprise');
      expect(appLabels('Reports')).toEqual(['Reports', 'Enterprise']);
      expect(appActive('Reports')).toBe('Enterprise');
      expect(screen.queryByRole('navigation', { name: 'Main navigation' })).toBeNull();
    });

    it('shows the Admin sidebar on Settings, with the footer Settings marked', () => {
      renderAt('/settings');
      expect(appLabels('Admin')).toEqual(['Company', 'Customize', 'Automation', 'Security', 'Billing']);
      expect(appActive('Admin')).toBe('Company');
      expect(screen.getByRole('link', { name: 'Settings' })).toHaveClass('active');
    });

    it('keeps the Inventory sidebar on Selling pages that also sit in Accounting', () => {
      renderAt('/invoices');
      expect(activeLabel()).toBe('Selling');
    });

    it('keeps the Accounting sidebar, and its tabs, when Customer bills is opened from it', () => {
      sessionStorage.setItem('softdigit:sidebar-app', 'accounting');
      renderAt('/invoices', <><Sidebar collapsed={false} onCollapsedChange={vi.fn()} /><ModuleNavigation /></>);
      expect(appActive('Accounting')).toBe('Receivables');
      const tabs = screen.getByRole('navigation', { name: 'Receivables navigation' });
      expect(within(tabs).getByRole('link', { name: 'Customer bills' })).toHaveAttribute('aria-current', 'page');
      expect(screen.queryByRole('navigation', { name: 'Selling navigation' })).toBeNull();
    });

    it('shows each section as an icon with its name under it in the mini sidebar', () => {
      const { container } = renderAt('/accounting/setup', <Sidebar collapsed onCollapsedChange={vi.fn()} />);
      expect(screen.queryByTestId('sidebar-app-title')).toBeNull();
      expect(appLabels('Accounting')).toEqual(['Home', 'Receivables', 'Payables', 'Setup']);
      expect(container.querySelector('.simple-nav-link.mini.active')).toHaveTextContent('Home');
    });
  });

  it('leaves out entries the user cannot open', () => {
    state.role = 'SALES';
    state.permissions = ['shop:read'];
    state.config = config(['sales', 'invoices', 'payments', 'customers']);
    renderAt('/sales');
    expect(navLabels()).toEqual(['Selling', 'People', 'More tools']);
  });

  it('shows the everyday entries as an icon with its name under it in the mini sidebar', () => {
    const { container } = renderAt('/products', <Sidebar collapsed onCollapsedChange={vi.fn()} />);
    expect(container.querySelector('aside')).toHaveAttribute('data-sidebar-mode', 'mini');
    // People and More tools only show once the sidebar is opened.
    expect(navLabels()).toEqual(['Home', 'Products', 'Stock', 'Buying', 'Selling']);
    expect(container.querySelectorAll('.simple-nav-link.mini .simple-mini-label')).toHaveLength(5);
    expect(activeLabel()).toBe('Products');
    expect(screen.getByRole('link', { name: 'Help' })).toHaveClass('mini');
  });

  it('shows every entry in the mini sidebar while the tour runs', () => {
    useWalkthroughStore.setState({ open: true });
    try {
      renderAt('/products', <Sidebar collapsed onCollapsedChange={vi.fn()} />);
      expect(navLabels()).toEqual(['Home', 'Products', 'Stock', 'Buying', 'Selling', 'People', 'More tools']);
    } finally {
      useWalkthroughStore.setState({ open: false });
    }
  });

  it('shows icon and name side by side in the full sidebar', () => {
    const { container } = renderAt('/products');
    expect(container.querySelector('aside')).toHaveAttribute('data-sidebar-mode', 'full');
    expect(container.querySelector('.simple-nav-link.mini')).toBeNull();
    expect(container.querySelectorAll('.simple-nav-link strong')).toHaveLength(7);
  });

  it('switches between full and mini from the menu button, like YouTube', () => {
    const onCollapsedChange = vi.fn();
    const { unmount } = renderAt('/products', <Sidebar collapsed={false} onCollapsedChange={onCollapsedChange} />);
    const collapse = screen.getByRole('button', { name: 'Collapse sidebar' });
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(collapse);
    expect(onCollapsedChange).toHaveBeenLastCalledWith(true);
    unmount();

    renderAt('/products', <Sidebar collapsed onCollapsedChange={onCollapsedChange} />);
    const expand = screen.getByRole('button', { name: 'Expand sidebar' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(expand);
    expect(onCollapsedChange).toHaveBeenLastCalledWith(false);
  });

  it('never hides on desktop: no pin, no hover rail', () => {
    const { container } = renderAt('/products', <Sidebar collapsed onCollapsedChange={vi.fn()} />);
    const aside = container.querySelector('aside')!;
    expect(aside).not.toHaveAttribute('inert');
    expect(aside.className).not.toContain('-translate-x-full');
    expect(screen.queryByRole('button', { name: /Keep sidebar open|Hide sidebar/ })).not.toBeInTheDocument();
  });

  it('uses the full sidebar in the phone drawer, closed from its menu button', () => {
    const onMobileOpenChange = vi.fn();
    const { container } = renderAt('/products', <Sidebar collapsed isMobile mobileOpen onMobileOpenChange={onMobileOpenChange} onCollapsedChange={vi.fn()} />);
    expect(container.querySelector('aside')).toHaveAttribute('data-sidebar-mode', 'drawer');
    expect(container.querySelector('.simple-nav-link.mini')).toBeNull();
    fireEvent.click(screen.getByTestId('sidebar-menu-button'));
    expect(onMobileOpenChange).toHaveBeenCalledWith(false);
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

  it('shows the Stock pages on stock pages, without Products, Goods Receipt or Goods Issues', () => {
    renderAt('/stock-transfers', <ModuleNavigation />);
    const tabs = tabLinks('Stock navigation');
    expect(tabs).toEqual(['Stock overview', 'Move stock', 'Storage areas', 'Print labels', 'Stock counts']);
    expect(within(screen.getByRole('navigation', { name: 'Stock navigation' })).getByRole('link', { name: 'Move stock' })).toHaveClass('module-active');
  });

  it('shows Goods Issues among the Buying pages', () => {
    renderAt('/goods-issues', <ModuleNavigation />);
    const nav = within(screen.getByRole('navigation', { name: 'Buying navigation' }));
    expect(nav.getByRole('link', { name: 'Goods Issues' })).toHaveClass('module-active');
  });

  it('shows the Buying pages on Goods Receipt, with the group landing first', () => {
    renderAt('/goods-receipts/new', <ModuleNavigation />);
    expect(tabLinks('Buying navigation')).toEqual(['Buying', 'Purchase orders', 'Goods Receipt', 'Goods Issues', 'Return items', 'RFQ', 'Supplier agreements', 'Supplier bills', 'Pay suppliers', 'Supplier portal']);
    const nav = within(screen.getByRole('navigation', { name: 'Buying navigation' }));
    expect(nav.getByRole('link', { name: 'Goods Receipt' })).toHaveClass('module-active');
    expect(nav.getByRole('link', { name: 'Goods Receipt' })).toHaveAttribute('href', '/goods-receipts');
  });

  it('shows the Selling pages on a selling page', () => {
    renderAt('/payments', <ModuleNavigation />);
    expect(tabLinks('Selling navigation')).toEqual(['Selling', 'Point of sale', 'Pricing', 'Sales', 'Quotations', 'Invoices', 'Payments', 'E-Way Bills', 'Returns & refunds', 'Store closing']);
  });

  it('shows People without Users and roles (those live in Settings)', () => {
    renderAt('/customers', <ModuleNavigation />);
    expect(tabLinks('People navigation')).toEqual(['People', 'Customers', 'Customer groups', 'Suppliers']);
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
    expect(link('Goods Receipt')).toHaveAttribute('href', '/goods-receipts');
    expect(link('Purchase orders')).toHaveAttribute('href', '/purchase-orders');
    expect(link('Pay suppliers')).toHaveAttribute('href', '/supplier-payments');
    expect(screen.getByRole('link', { name: 'See all tools' })).toHaveAttribute('href', '/tools');
  });

  it('opens Goods Issues from the Buying group', () => {
    renderAt('/tools?section=buying', <ToolsPage />);
    fireEvent.click(screen.getByRole('link', { name: /^Goods Issues/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/goods-issues');
  });

  it('filters tasks by the search box', () => {
    renderAt('/tools?section=selling', <ToolsPage />);
    fireEvent.change(screen.getByPlaceholderText(/Find a task/), { target: { value: 'e-way' } });
    expect(screen.getAllByRole('link').filter((l) => l.classList.contains('tool-link')).map((l) => l.querySelector('strong')?.textContent)).toEqual(['E-Way Bills']);
  });
});

describe('application launcher', () => {
  beforeEach(() => {
    state.role = 'OWNER';
    state.permissions = [];
    state.config = config(['dashboard', 'products', 'warehouse', 'customers', 'invoices', 'payments', 'supplier-bills', 'eway-bills', 'settings', 'reports', 'sales']);
    useLauncherStore.setState({ open: false });
  });

  it('opens from the header with one tile per app and the current one marked', () => {
    renderAt('/eway-bills', <ApplicationLauncher />);
    fireEvent.click(screen.getByRole('button', { name: 'Open application launcher' }));
    const tiles = within(screen.getByTestId('app-launcher')).getAllByRole('button');
    // Reports is an app of its own; Admin is not a tile (its pages open from Settings).
    expect(tiles.map((t) => t.querySelector('strong')?.textContent)).toEqual(['Inventory', 'Accounting', 'Compliance', 'Reports']);
    expect(tiles[2]).toHaveAttribute('aria-current', 'true');
  });

  it('keeps Admin out of the launcher for users who are not org admins', () => {
    state.role = 'SALES';
    renderAt('/sales', <ApplicationLauncher />);
    fireEvent.click(screen.getByRole('button', { name: 'Open application launcher' }));
    expect(within(screen.getByTestId('app-launcher')).getAllByRole('button').map((t) => t.querySelector('strong')?.textContent)).not.toContain('Admin');
  });
});
