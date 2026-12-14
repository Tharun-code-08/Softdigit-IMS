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

describe('simple sidebar', () => {
  beforeEach(() => {
    sessionStorage.clear();
    document.body.classList.remove('sidebar-resizing');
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
    ['/goods-issues', 'Stock'],
    ['/goods-issues/new', 'Stock'],
    ['/stock-transfers', 'Stock'],
    ['/storage-locations', 'Stock'],
    ['/barcode-print', 'Stock'],
    ['/goods-receipts', 'Buying'],
    ['/goods-receipts/new', 'Buying'],
    ['/purchase-orders', 'Buying'],
    ['/pos', 'Selling'],
    ['/quotations/new', 'Selling'],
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
      expect(appLabels('Admin')).toEqual(['Company', 'Customize', 'Automation', 'Communication', 'Security', 'Billing']);
      expect(appActive('Admin')).toBe('Company');
      expect(screen.getByRole('link', { name: 'Settings' })).toHaveClass('active');
    });

    // One app per page: the tab last showing Inventory does not keep its sidebar on another app's page.
    it.each([
      ['/invoices', 'Accounting', 'Receivables'],
      ['/credit-notes', 'Accounting', 'Receivables'],
      ['/payments', 'Accounting', 'Receivables'],
      ['/store-closing', 'Accounting', 'Receivables'],
      ['/supplier-bills', 'Accounting', 'Payables'],
      ['/supplier-payments', 'Accounting', 'Payables'],
      ['/eway-bills', 'Compliance', 'E-way bills'],
    ])('shows %s with the %s sidebar, on %s', (url, app, section) => {
      sessionStorage.setItem('softdigit:sidebar-app', 'inventory');
      renderAt(url);
      expect(appActive(app)).toBe(section);
      expect(screen.queryByRole('navigation', { name: 'Main navigation' })).toBeNull();
    });

    it('shows the Receivables tabs on Customer bills, with Store closing among them', () => {
      sessionStorage.setItem('softdigit:sidebar-app', 'inventory');
      renderAt('/invoices', <><Sidebar collapsed={false} onCollapsedChange={vi.fn()} /><ModuleNavigation /></>);
      expect(appActive('Accounting')).toBe('Receivables');
      const tabs = screen.getByRole('navigation', { name: 'Receivables navigation' });
      expect(within(tabs).getByRole('link', { name: 'Customer bills' })).toHaveAttribute('aria-current', 'page');
      expect(within(tabs).getAllByRole('link').map((l) => l.textContent).slice(0, 6)).toEqual(['Receivables', 'Customer bills', 'Credit notes', 'Customer payments', 'Store closing', 'Account statements']);
      expect(within(tabs).queryByRole('link', { name: 'Customers' })).toBeNull();
      expect(screen.queryByRole('navigation', { name: 'Selling navigation' })).toBeNull();
    });

    it('opens customers and suppliers with the Inventory sidebar, even from Accounting', () => {
      sessionStorage.setItem('softdigit:sidebar-app', 'accounting');
      sessionStorage.setItem('softdigit:last-app', 'accounting');
      renderAt('/customers?app=accounting', <><Sidebar collapsed={false} onCollapsedChange={vi.fn()} /><ModuleNavigation /></>);
      expect(activeLabel()).toBe('People');
      expect(screen.getByRole('navigation', { name: 'People navigation' })).toBeInTheDocument();
      expect(screen.queryByRole('navigation', { name: 'Accounting navigation' })).toBeNull();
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

  it('uses the two-headed arrow for the switch, turned a quarter in mini', () => {
    const { container, unmount } = renderAt('/products', <Sidebar collapsed={false} onCollapsedChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toHaveClass('simple-sidebar-toggle');
    expect(container.querySelector('aside')).toHaveStyle({ width: '240px' });
    unmount();
    const mini = renderAt('/products', <Sidebar collapsed onCollapsedChange={vi.fn()} />);
    expect(mini.container.querySelector('aside')).toHaveClass('is-mini');
    expect(mini.container.querySelector('aside')).toHaveStyle({ width: '72px' });
  });

  it('takes the width it is given', () => {
    const { container } = renderAt('/products', <Sidebar collapsed={false} width={312} onWidthChange={vi.fn()} onCollapsedChange={vi.fn()} />);
    expect(container.querySelector('aside')).toHaveStyle({ width: '312px' });
  });

  it('drags the right edge to a new width and saves it on release', () => {
    const onWidthChange = vi.fn();
    renderAt('/products', <Sidebar collapsed={false} width={280} onWidthChange={onWidthChange} onCollapsedChange={vi.fn()} />);
    const handle = screen.getByRole('separator', { name: 'Resize sidebar' });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 280 });
    expect(document.body).toHaveClass('sidebar-resizing');
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 300 });
    expect(onWidthChange).toHaveBeenLastCalledWith(300, false);
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 900 });
    expect(onWidthChange).toHaveBeenLastCalledWith(360, false);
    fireEvent.pointerUp(handle, { pointerId: 1 });
    // The parent has not re-rendered in this test, so the saved width is the one it was given.
    expect(onWidthChange).toHaveBeenLastCalledWith(280, true);
    expect(document.body).not.toHaveClass('sidebar-resizing');
  });

  it('folds to mini when the edge is pulled far left, keeping the width from before the drag', () => {
    const onWidthChange = vi.fn();
    const onCollapsedChange = vi.fn();
    const client = new QueryClient();
    const tree = (collapsed: boolean, width: number) => <QueryClientProvider client={client}><MemoryRouter initialEntries={['/products']}>
      <Sidebar collapsed={collapsed} width={width} onWidthChange={onWidthChange} onCollapsedChange={onCollapsedChange} />
    </MemoryRouter></QueryClientProvider>;
    const { rerender } = render(tree(false, 316));
    const handle = screen.getByRole('separator', { name: 'Resize sidebar' });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 316 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 150 });
    expect(onWidthChange).toHaveBeenLastCalledWith(200, false);
    rerender(tree(false, 200));
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 90 });
    expect(onCollapsedChange).toHaveBeenLastCalledWith(true);
    rerender(tree(true, 200));
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(onWidthChange).toHaveBeenLastCalledWith(316, true);
  });

  it('opens a mini sidebar when its edge is dragged out', () => {
    const onWidthChange = vi.fn();
    const onCollapsedChange = vi.fn();
    renderAt('/products', <Sidebar collapsed width={280} onWidthChange={onWidthChange} onCollapsedChange={onCollapsedChange} />);
    const handle = screen.getByRole('separator', { name: 'Resize sidebar' });
    expect(handle).toHaveAttribute('aria-valuetext', 'Collapsed');
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 72 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 120 });
    expect(onCollapsedChange).not.toHaveBeenCalled();
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 220 });
    expect(onCollapsedChange).toHaveBeenLastCalledWith(false);
    expect(onWidthChange).toHaveBeenLastCalledWith(220, false);
  });

  it('resizes from the keyboard and resets on double-click', () => {
    const onWidthChange = vi.fn();
    const onCollapsedChange = vi.fn();
    const { unmount } = renderAt('/products', <Sidebar collapsed={false} width={240} onWidthChange={onWidthChange} onCollapsedChange={onCollapsedChange} />);
    const handle = screen.getByRole('separator', { name: 'Resize sidebar' });
    expect(handle).toHaveAttribute('aria-valuenow', '240');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(onWidthChange).toHaveBeenLastCalledWith(256, true);
    fireEvent.keyDown(handle, { key: 'End' });
    expect(onWidthChange).toHaveBeenLastCalledWith(360, true);
    fireEvent.doubleClick(handle);
    expect(onWidthChange).toHaveBeenLastCalledWith(240, true);
    unmount();

    renderAt('/products', <Sidebar collapsed={false} width={200} onWidthChange={onWidthChange} onCollapsedChange={onCollapsedChange} />);
    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize sidebar' }), { key: 'ArrowLeft' });
    expect(onCollapsedChange).toHaveBeenLastCalledWith(true);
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
    expect(screen.queryByRole('button', { name: /Collapse sidebar|Expand sidebar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('separator', { name: 'Resize sidebar' })).not.toBeInTheDocument();
    expect(container.querySelector('aside')).not.toHaveAttribute('style');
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

  it('shows the Stock pages on stock pages, with Goods Issues, without Products or Goods Receipt', () => {
    renderAt('/stock-transfers', <ModuleNavigation />);
    const tabs = tabLinks('Stock navigation');
    expect(tabs).toEqual(['Stock overview', 'Move stock', 'Goods Issues', 'Storage areas', 'Print labels', 'Stock counts']);
    expect(within(screen.getByRole('navigation', { name: 'Stock navigation' })).getByRole('link', { name: 'Move stock' })).toHaveClass('module-active');
  });

  it('shows Goods Issues among the Stock pages, not the Buying ones', () => {
    renderAt('/goods-issues', <ModuleNavigation />);
    const nav = within(screen.getByRole('navigation', { name: 'Stock navigation' }));
    expect(nav.getByRole('link', { name: 'Goods Issues' })).toHaveClass('module-active');
    expect(screen.queryByRole('navigation', { name: 'Buying navigation' })).toBeNull();
  });

  it('shows the Buying pages on Goods Receipt, with the group landing first', () => {
    renderAt('/goods-receipts/new', <ModuleNavigation />);
    // Supplier bills and payments are Accounting pages (Payables); Goods Issues is a Stock page.
    expect(tabLinks('Buying navigation')).toEqual(['Buying', 'Purchase orders', 'Goods Receipt', 'Return items', 'RFQ', 'Supplier agreements', 'Supplier portal']);
    const nav = within(screen.getByRole('navigation', { name: 'Buying navigation' }));
    expect(nav.getByRole('link', { name: 'Goods Receipt' })).toHaveClass('module-active');
    expect(nav.getByRole('link', { name: 'Goods Receipt' })).toHaveAttribute('href', '/goods-receipts');
  });

  it('shows the Selling pages on a selling page', () => {
    renderAt('/sales', <ModuleNavigation />);
    // Invoices, payments, credit notes and store closing are Accounting pages; e-way bills a Compliance page.
    expect(tabLinks('Selling navigation')).toEqual(['Selling', 'Point of sale', 'Pricing', 'Sales', 'Quotations']);
  });

  it('shows the Payables tabs on Supplier bills, not the Buying ones', () => {
    renderAt('/supplier-bills', <ModuleNavigation />);
    expect(tabLinks('Payables navigation')).toEqual(['Payables', 'Supplier bills', 'Pay suppliers', 'Payment orders', 'Landed costs']);
    expect(screen.queryByRole('navigation', { name: 'Buying navigation' })).toBeNull();
  });

  it('shows the Receivables tabs on Store closing and on Customer payments, not the Selling ones', () => {
    const { unmount } = renderAt('/store-closing', <ModuleNavigation />);
    expect(within(screen.getByRole('navigation', { name: 'Receivables navigation' })).getByRole('link', { name: 'Store closing' })).toHaveClass('module-active');
    unmount();
    renderAt('/payments/new', <ModuleNavigation />);
    expect(within(screen.getByRole('navigation', { name: 'Receivables navigation' })).getByRole('link', { name: 'Customer payments' })).toHaveClass('module-active');
    expect(screen.queryByRole('navigation', { name: 'Selling navigation' })).toBeNull();
  });

  it('shows no Selling tabs on e-way bills, the one Transport page of Compliance', () => {
    renderAt('/eway-bills', <ModuleNavigation />);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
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
    // Supplier bills and payments are in Accounting; Goods Issues is under Stock.
    for (const name of ['Pay suppliers', 'Supplier bills', 'Goods Issues']) expect(screen.queryByRole('link', { name: new RegExp(`^${name}`) })).toBeNull();
    expect(screen.getByRole('link', { name: 'See all tools' })).toHaveAttribute('href', '/tools');
  });

  it('opens Goods Issues from the Stock group', () => {
    renderAt('/tools?section=stock', <ToolsPage />);
    fireEvent.click(screen.getByRole('link', { name: /^Goods Issues/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/goods-issues');
  });

  it('filters tasks by the search box', () => {
    renderAt('/tools?section=selling', <ToolsPage />);
    const tasks = () => screen.queryAllByRole('link').filter((l) => l.classList.contains('tool-link')).map((l) => l.querySelector('strong')?.textContent);
    expect(tasks()).toEqual(['Point of sale', 'Pricing', 'Sales', 'Quotations']);
    fireEvent.change(screen.getByPlaceholderText(/Find a task/), { target: { value: 'offer' } });
    expect(tasks()).toEqual(['Pricing', 'Quotations']);
    // E-way bills are a Compliance page and invoices an Accounting one: Selling no longer lists them.
    for (const word of ['e-way', 'invoice', 'store closing']) {
      fireEvent.change(screen.getByPlaceholderText(/Find a task/), { target: { value: word } });
      expect(tasks()).toEqual([]);
    }
    expect(screen.getByRole('heading', { name: 'No matching tasks' })).toBeInTheDocument();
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
