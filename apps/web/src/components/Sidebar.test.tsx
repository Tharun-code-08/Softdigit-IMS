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
    ['/goods-receipts', 'Buying'],
    ['/goods-receipts/new', 'Buying'],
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
    ['/accounting/journals', 'More tools'],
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

  it('shows the Stock pages on stock pages, without Products or Receive stock', () => {
    renderAt('/goods-issues', <ModuleNavigation />);
    const tabs = tabLinks('Stock navigation');
    expect(tabs).toEqual(['Stock overview', 'Send stock', 'Move stock', 'Storage areas', 'Print labels', 'Stock counts']);
    expect(within(screen.getByRole('navigation', { name: 'Stock navigation' })).getByRole('link', { name: 'Send stock' })).toHaveClass('module-active');
  });

  it('shows the Buying pages on Receive stock, with the group landing first', () => {
    renderAt('/goods-receipts/new', <ModuleNavigation />);
    expect(tabLinks('Buying navigation')).toEqual(['Buying', 'Purchase orders', 'Receive stock', 'Return items', 'Ask for prices', 'Supplier agreements', 'Supplier bills', 'Pay suppliers', 'Supplier portal']);
    const nav = within(screen.getByRole('navigation', { name: 'Buying navigation' }));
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
    expect(link('Receive stock')).toHaveAttribute('href', '/goods-receipts');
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
    expect(tiles.map((t) => t.querySelector('strong')?.textContent)).toEqual(['Inventory', 'Accounting', 'Compliance', 'Admin']);
    expect(tiles[2]).toHaveAttribute('aria-current', 'true');
  });

  it('keeps Admin out of the launcher for users who are not org admins', () => {
    state.role = 'SALES';
    renderAt('/sales', <ApplicationLauncher />);
    fireEvent.click(screen.getByRole('button', { name: 'Open application launcher' }));
    expect(within(screen.getByTestId('app-launcher')).getAllByRole('button').map((t) => t.querySelector('strong')?.textContent)).not.toContain('Admin');
  });
});

describe('auto-hide sidebar (desktop, not pinned)', () => {
  const autoHide = (props: Partial<React.ComponentProps<typeof Sidebar>> = {}) => (
    <Sidebar collapsed={false} onCollapsedChange={vi.fn()} autoHide shown={false} onPeek={vi.fn()} onPinnedChange={vi.fn()} {...props} />
  );

  it('stays hidden and out of the tab order until shown', () => {
    const { container } = renderAt('/products', autoHide());
    const aside = container.querySelector('aside')!;
    expect(aside).toHaveAttribute('data-sidebar-mode', 'auto-hide');
    expect(aside).toHaveAttribute('inert');
    expect(aside.className).toContain('-translate-x-full');
  });

  it('asks to show on hover and to hide when the pointer leaves', () => {
    const onPeek = vi.fn();
    const { container } = renderAt('/products', autoHide({ onPeek, shown: true }));
    const aside = container.querySelector('aside')!;
    expect(aside).not.toHaveAttribute('inert');
    fireEvent.mouseEnter(aside);
    expect(onPeek).toHaveBeenLastCalledWith(true);
    fireEvent.mouseLeave(aside);
    expect(onPeek).toHaveBeenLastCalledWith(false);
  });

  it('shows full labels and a pin button that keeps it open', () => {
    const onPinnedChange = vi.fn();
    const { container } = renderAt('/products', autoHide({ onPinnedChange, shown: true, collapsed: true }));
    // Even when the pinned sidebar was collapsed to icons, the hover sidebar shows labels.
    expect(container.querySelector('.simple-nav-link strong')).not.toBeNull();
    expect(container.querySelector('.simple-nav-link.icon-only')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Keep sidebar open' }));
    expect(onPinnedChange).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('button', { name: 'Collapse sidebar' })).not.toBeInTheDocument();
  });

  it('offers to hide again once pinned', () => {
    const onPinnedChange = vi.fn();
    renderAt('/products', <Sidebar collapsed={false} onCollapsedChange={vi.fn()} onPinnedChange={onPinnedChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide sidebar until hovered' }));
    expect(onPinnedChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument();
  });
});
