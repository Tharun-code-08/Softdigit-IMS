/**
 * First path segment of each tenant module's pages -> its module registry key
 * (apps/api/src/common/config/module-registry.ts). Paths not listed are not
 * module pages (profile, help, tools…) and are never gated.
 */
const MODULE_BY_SEGMENT: Record<string, string> = {
  dashboard: 'dashboard',
  companies: 'companies',
  plants: 'plants',
  'storage-locations': 'storage-locations',
  products: 'products',
  pricing: 'pricing',
  suppliers: 'suppliers',
  customers: 'customers',
  // Every HR page is the employees module's, gated by its API routes. The two old addresses lead to /hr.
  hr: 'employees',
  employees: 'employees',
  payroll: 'employees',
  // Customer groups, territories and sales persons lived at /crm until the CRM app took that address.
  'customer-groups': 'crm-groups',
  crm: 'crm',
  rfqs: 'rfqs',
  contracts: 'contracts',
  'purchase-orders': 'purchase-orders',
  'goods-receipts': 'goods-receipts',
  returns: 'returns',
  'supplier-portal': 'supplier-portal',
  'supplier-bills': 'supplier-bills',
  'supplier-payments': 'supplier-payments',
  quotations: 'sales-quotations',
  sales: 'sales',
  'goods-issues': 'goods-issues',
  invoices: 'invoices',
  // Pages gated in the API by another module's key (`@RequiresModule` on their controllers).
  'credit-notes': 'invoices',
  pos: 'invoices',
  // B3.3-B3.5 pages, gated by their module.
  'material-requests': 'purchase-orders',
  'price-updates': 'purchase-orders',
  'landed-costs': 'goods-receipts',
  'delivery-notes': 'dispatch',
  'serial-numbers': 'serials',
  statements: 'reports',
  stocktakes: 'warehouse',
  'store-closing': 'payments',
  'eway-bills': 'eway-bills',
  payments: 'payments',
  accounting: 'accounting',
  'stock-transfers': 'stock-transfers',
  warehouse: 'warehouse',
  reports: 'reports',
  notifications: 'notifications',
  approvals: 'approvals',
  'barcode-print': 'barcode-print',
  settings: 'settings',
  upgrade: 'upgrade',
};

/**
 * Each module's app, mirrored by hand from the API registry (`app` in module-registry.ts;
 * the API's module-registry.spec.ts reads this map and fails when they differ). Modules
 * not listed belong to Inventory.
 */
export const MODULE_APP: Record<string, 'inventory' | 'crm' | 'accounting' | 'compliance' | 'hr' | 'reports' | 'admin' | 'shared'> = {
  companies: 'admin',
  plants: 'admin',
  settings: 'admin',
  'api-access': 'admin',
  upgrade: 'admin',
  crm: 'crm',
  'supplier-bills': 'accounting',
  'supplier-payments': 'accounting',
  invoices: 'accounting',
  payments: 'accounting',
  accounting: 'accounting',
  compliance: 'compliance',
  'eway-bills': 'compliance',
  employees: 'hr',
  reports: 'reports',
  notifications: 'shared',
  approvals: 'shared',
};

/** Other apps that show pages of a module (mirrors `alsoInApps`): account statements sit under Accounting. */
export const MODULE_ALSO_IN: Record<string, ('inventory' | 'crm' | 'accounting' | 'compliance' | 'hr' | 'reports' | 'admin')[]> = {
  reports: ['accounting'],
};

/** Every module key the web routes know (for tests). */
export const MODULE_BY_SEGMENT_VALUES: string[] = [...new Set(Object.values(MODULE_BY_SEGMENT))];

export function moduleKeyForPath(pathname: string): string | null {
  const segment = pathname.split('/').find(Boolean);
  return segment ? (MODULE_BY_SEGMENT[segment] ?? null) : null;
}
