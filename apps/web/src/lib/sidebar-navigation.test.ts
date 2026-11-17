import { describe, expect, it } from 'vitest';
import type { MeConfig, MeSidebarLink } from '@/api/me-config';
import { menuIcons } from '@/config/iconMap';
import { SIDEBAR_SECTIONS, applySidebarPreferences, flattenLinks, sectionsFromMeConfig } from './sidebar-navigation';

const link = (key: string, label: string, path: string, icon: string, locked = false): MeSidebarLink => ({ key, label, path, icon, locked });

/** What GET /me/config returns for an org admin with no published config (registry defaults). */
function defaultConfig(): MeConfig {
  return {
    version: 0,
    modules: {},
    preferences: {},
    sidebar: [
      { id: 'overview', title: 'Overview', children: [link('dashboard', 'Dashboard', '/dashboard', 'dashboard')] },
      { id: 'master-data', title: 'Catalog & contacts', children: [
        link('storage-locations', 'Storage Locations', '/storage-locations', 'storageLocations'),
        link('products', 'Products', '/products', 'products'),
        link('suppliers', 'Suppliers', '/suppliers', 'suppliers'),
        link('customers', 'Customers', '/customers', 'customers'),
      ] },
      { id: 'procurement', title: 'Purchasing', children: [
        link('rfqs', 'Quote Requests', '/rfqs', 'rfqs'),
        link('contracts', 'Contracts', '/contracts', 'contracts'),
        link('purchase-orders', 'Purchase Orders', '/purchase-orders', 'purchaseOrders'),
        link('goods-receipts', 'Receive Stock', '/goods-receipts', 'goodsReceipt'),
        link('returns', 'Return Stock', '/returns', 'goodsReturns'),
        link('supplier-portal', 'Supplier Portal', '/supplier-portal', 'supplierPortal'),
        link('supplier-bills', 'Supplier Bills', '/supplier-bills', 'supplierBills'),
        link('supplier-payments', 'Supplier Payments', '/supplier-payments', 'supplierPayments'),
      ] },
      { id: 'sales-finance', title: 'Sales & billing', children: [
        link('sales-quotations', 'Sales Quotations', '/quotations', 'salesQuotations'),
        link('sales', 'Sales Orders', '/sales', 'sales'),
        link('goods-issues', 'Send Stock', '/goods-issues', 'goodsIssue'),
        link('invoices', 'Invoices', '/invoices', 'invoices'),
        link('eway-bills', 'E-Way Bills', '/eway-bills', 'ewayBills'),
        link('payments', 'Payments', '/payments', 'payments'),
      ] },
      { id: 'operations', title: 'Inventory & tools', children: [
        link('stock-transfers', 'Stock Transfers', '/stock-transfers', 'stockTransfers'),
        link('warehouse', 'Warehouse', '/warehouse', 'warehouseOps'),
        link('reports', 'Reports', '/reports', 'reports'),
        link('approvals', 'Approvals', '/approvals', 'approvals'),
        link('barcode-print', 'Print Labels', '/barcode-print', 'printLabels'),
      ] },
    ],
  };
}

const without = (config: MeConfig, keys: string[]): MeConfig => ({
  ...config,
  sidebar: config.sidebar
    .map(section => ({ ...section, children: section.children.filter(child => !keys.includes(child.key)) }))
    .filter(section => section.children.length > 0),
});

const strip = (sections: ReturnType<typeof sectionsFromMeConfig>) =>
  sections.map(s => ({ id: s.id, title: s.title, links: flattenLinks(s.children).map(l => [l.label, l.path, l.icon, l.badge?.type ?? null]) }));

describe('sectionsFromMeConfig', () => {
  it('renders exactly the built-in sidebar for the default config', () => {
    expect(strip(sectionsFromMeConfig(defaultConfig()))).toEqual(strip(SIDEBAR_SECTIONS));
  });

  it('drops modules the server left out', () => {
    const config = without(defaultConfig(), ['reports', 'contracts', 'dashboard']);
    const paths = sectionsFromMeConfig(config).flatMap(s => flattenLinks(s.children)).map(t => t.path);
    expect(paths).not.toContain('/reports');
    expect(paths).not.toContain('/contracts');
    expect(sectionsFromMeConfig(config).map(s => s.id)).not.toContain('overview');
  });

  it('keeps the client-only Platform Admin link, even when every module of its section is disabled', () => {
    const bare = without(defaultConfig(), ['stock-transfers', 'warehouse', 'reports', 'approvals', 'barcode-print']);
    expect(sectionsFromMeConfig(bare).at(-1)).toMatchObject({ id: 'operations' });
    expect(flattenLinks(sectionsFromMeConfig(bare).at(-1)!.children).map(t => t.path)).toContain('/platform/subscriptions');
  });

  it('uses server labels, keys and lock flags, and falls back to a known icon', () => {
    const config = defaultConfig();
    config.sidebar[2].children[1] = { ...config.sidebar[2].children[1], label: 'Agreements', locked: true };
    config.sidebar[2].children[2] = { ...config.sidebar[2].children[2], icon: 'not-an-icon' };
    const procurement = sectionsFromMeConfig(config).find(s => s.id === 'procurement')!;
    const [, contracts, po] = flattenLinks(procurement.children);
    expect(contracts).toMatchObject({ label: 'Agreements', moduleKey: 'contracts', locked: true });
    expect(po.icon).toBe(menuIcons.purchaseOrders);
  });

  it('ignores sections it does not know', () => {
    const config = defaultConfig();
    config.sidebar.push({ id: 'ghost', title: 'Ghost', children: [link('ghost', 'Ghost', '/ghost', 'dashboard')] });
    expect(sectionsFromMeConfig(config).flatMap(s => flattenLinks(s.children)).map(t => t.path)).not.toContain('/ghost');
  });

  it('applies the user sidebar preferences within each section', () => {
    const config = defaultConfig();
    config.preferences = { sidebar: { pinned: ['customers'], order: ['suppliers', 'products'] } };
    const master = sectionsFromMeConfig(config).find(s => s.id === 'master-data')!;
    expect(flattenLinks(master.children).map(l => l.path)).toEqual(['/customers', '/suppliers', '/products', '/storage-locations']);
  });
});

describe('applySidebarPreferences', () => {
  const items = ['a', 'b', 'c', 'd'].map(key => ({ key }));
  it('keeps server order without preferences', () => {
    expect(applySidebarPreferences(items, undefined)).toBe(items);
  });
  it('puts pinned first, then ordered, then the rest in server order', () => {
    expect(applySidebarPreferences(items, { pinned: ['d'], order: ['c'] }).map(i => i.key)).toEqual(['d', 'c', 'a', 'b']);
  });
});

describe('sectionsFromMeConfig with tenant extensions (#196)', () => {
  it('shows extension entries the server sends, after the section modules, with their icon', () => {
    const config = defaultConfig();
    config.sidebar[4].children.push(link('ext:pharma-cold-chain:cold-chain-log', 'Temperature log', '/extensions/pharma-cold-chain/temperature-logs', 'storageLocations'));
    const operations = sectionsFromMeConfig(config).find((s) => s.id === 'operations')!;
    const links = flattenLinks(operations.children);
    const entry = links.find((l) => l.path === '/extensions/pharma-cold-chain/temperature-logs');
    expect(entry).toMatchObject({ label: 'Temperature log', moduleKey: 'ext:pharma-cold-chain:cold-chain-log', locked: false, icon: menuIcons.storageLocations });
    expect(links[links.length - 1]).toBe(entry);
  });
});
