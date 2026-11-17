import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { MeConfig } from '@/api/me-config';
import { MODULE_BY_SEGMENT_VALUES } from '@/lib/module-routes';
import { LAST_APP_KEY } from '@/lib/apps/use-active-app';
import { useLauncherStore } from '@/lib/apps/launcher-store';
import { Sidebar } from './Sidebar';
import { ApplicationLauncher } from './ApplicationLauncher';
import { ModuleNavigation } from './ModuleNavigation';

const state = { config: null as MeConfig | null, role: 'OWNER' };

function config(usable: string[]): MeConfig {
  // Every module, as a real /me/config sends.
  const keys = MODULE_BY_SEGMENT_VALUES;
  const modules: MeConfig['modules'] = {};
  for (const key of keys) modules[key] = { usable: usable.includes(key), blockedBy: usable.includes(key) ? null : 'config', label: key, config: { mandatoryFields: [], hiddenFields: [] } };
  return { version: 1, modules, sidebar: [], preferences: {} };
}

vi.mock('@/hooks/use-me-config', () => ({ useMeConfig: () => state.config }));
vi.mock('@/hooks/accounting/use-accounting-status', () => ({ useAccountingStatus: () => ({ data: { books: 'NOT_SET_UP' } }) }));
vi.mock('@/store/authStore', () => ({
  useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u', name: 'Owner One', role: state.role, permissions: [] }, clear: vi.fn() }),
}));
vi.mock('@/lib/route-preload', () => ({ preloadRoute: vi.fn() }));
vi.mock('@/lib/nav-analytics', () => ({ trackNavOpen: vi.fn() }));
vi.mock('@/components/ProfileMenuLinks', () => ({ ProfileMenuLinks: () => null }));
vi.mock('@/components/BrandLogo', () => ({ BrandLogo: () => null }));

const renderAt = (url: string, ui: React.ReactNode = <Sidebar collapsed={false} onCollapsedChange={vi.fn()} />) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

describe('app shell navigation', () => {
  beforeEach(() => {
    sessionStorage.clear();
    state.role = 'OWNER';
    state.config = config(['dashboard', 'products', 'warehouse', 'customers', 'invoices', 'payments', 'supplier-bills', 'eway-bills', 'settings', 'reports', 'sales']);
    useLauncherStore.setState({ open: false });
  });

  it("shows the page's app with its sections, and marks the page", () => {
    renderAt('/invoices');
    expect(screen.getByTestId('app-switcher')).toHaveAccessibleName('Accounting: switch app');
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(within(nav).getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Overview', 'Receivables', 'Payables']);
    expect(within(nav).getByRole('button', { name: 'Customer bills' })).toHaveAttribute('aria-current', 'page');
    // Billing is in Accounting, not Inventory.
    expect(within(nav).queryByRole('button', { name: 'Products' })).not.toBeInTheDocument();
  });

  it('keeps a shared page in the app last shown in the tab, else the home app', () => {
    renderAt('/products').unmount();
    expect(sessionStorage.getItem(LAST_APP_KEY)).toBe('inventory');
    sessionStorage.setItem(LAST_APP_KEY, 'accounting');
    renderAt('/customers').unmount();
    expect(screen.queryByTestId('app-switcher')).not.toBeInTheDocument();
    renderAt('/customers');
    expect(screen.getByTestId('app-switcher')).toHaveAccessibleName('Accounting: switch app');
  });

  it('shows one icon per section when collapsed', () => {
    renderAt('/products', <Sidebar collapsed onCollapsedChange={vi.fn()} />);
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(within(nav).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Overview', 'Catalog', 'Stock', 'Selling', 'Parties', 'Reports']);
  });

  it('opens the launcher from the switcher, with one tile per app and the current one marked', () => {
    renderAt(
      '/eway-bills',
      <>
        <Sidebar collapsed={false} onCollapsedChange={vi.fn()} />
        <ApplicationLauncher />
      </>,
    );
    fireEvent.click(screen.getByTestId('app-switcher'));
    const tiles = within(screen.getByTestId('app-launcher')).getAllByRole('button');
    expect(tiles.map((t) => t.textContent)).toEqual([
      'InventoryProducts, stock, buying and selling',
      'AccountingBills, payments, banking and the books',
      'ComplianceGST, TDS, e-invoicing and e-way bills',
      'AdminOrganisation, users, configuration and data',
    ]);
    expect(tiles[2]).toHaveAttribute('aria-current', 'true');
  });

  it('keeps Admin out of the launcher for users who are not org admins', () => {
    state.role = 'SALES';
    renderAt('/sales', <ApplicationLauncher />);
    fireEvent.click(screen.getByRole('button', { name: 'Open application launcher' }));
    expect(within(screen.getByTestId('app-launcher')).getAllByRole('button').map((t) => t.querySelector('strong')?.textContent)).not.toContain('Admin');
  });

  it("shows the current section's pages as tabs", () => {
    renderAt('/payments', <ModuleNavigation />);
    const tabs = screen.getByRole('navigation', { name: 'Receivables navigation' });
    expect(within(tabs).getAllByRole('link').map((l) => l.textContent)).toEqual(['Customer bills', 'Credit notes', 'Customer payments', 'Customers', 'Account statements']);
    expect(within(tabs).getByRole('link', { name: 'Customer payments' })).toHaveClass('module-active');
  });
});
