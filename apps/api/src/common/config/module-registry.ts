import { z } from 'zod';
import type { PlanFeature } from '../plans/plan-config';
import { ADMIN_APP_PERMISSIONS } from '../auth/permission-catalog';

export const SIDEBAR_SECTIONS = [
  { id: 'overview', title: 'Overview' },
  { id: 'master-data', title: 'Catalog & contacts' },
  { id: 'procurement', title: 'Purchasing' },
  { id: 'sales-finance', title: 'Sales & billing' },
  { id: 'accounting', title: 'Accounting' },
  { id: 'operations', title: 'Inventory & tools' },
] as const;

export type SidebarSectionId = (typeof SIDEBAR_SECTIONS)[number]['id'];

/**
 * The apps the product is split into (the launcher's tiles): each module belongs to
 * one, and the web app's manifest places every page in an app. A module may also show
 * pages in other apps (`alsoInApps`), and a few belong to none (`shared`).
 */
export const APPS = [
  { id: 'inventory', title: 'Inventory' },
  { id: 'crm', title: 'CRM' },
  { id: 'accounting', title: 'Accounting' },
  { id: 'compliance', title: 'Compliance' },
  { id: 'hr', title: 'HR' },
  { id: 'reports', title: 'Reports' },
  { id: 'admin', title: 'Admin' },
] as const;

export type AppId = (typeof APPS)[number]['id'];
export type ModuleApp = AppId | 'shared';

/**
 * Who may open an app at all, on top of its modules' own rules. Admin is for org
 * admins: its settings module is always on and has no permission of its own, so
 * "any of its modules is usable" would open it to everyone.
 */
/**
 * Each app's own access rule. Admin opens for anyone holding one of the Admin
 * permissions (apps plan S8b: ADMIN_APP_PERMISSIONS), which only OWNER and ADMIN
 * hold by default.
 */
export const APP_ACCESS: Readonly<Record<AppId, { anyPermission: readonly string[] | null }>> = {
  inventory: { anyPermission: null },
  crm: { anyPermission: null },
  accounting: { anyPermission: null },
  compliance: { anyPermission: null },
  hr: { anyPermission: null },
  reports: { anyPermission: null },
  admin: { anyPermission: ADMIN_APP_PERMISSIONS },
};

// Order within a section is the sidebar order.
export const MODULE_KEYS = [
  'dashboard',
  'companies',
  'plants',
  'storage-locations',
  'products',
  'pricing',
  'suppliers',
  'customers',
  'employees',
  'crm-groups',
  'crm',
  'rfqs',
  'contracts',
  'purchase-orders',
  'goods-receipts',
  'serials',
  'returns',
  'supplier-portal',
  'supplier-bills',
  'supplier-payments',
  'sales-quotations',
  'sales',
  'dispatch',
  'goods-issues',
  'invoices',
  'eway-bills',
  'payments',
  'accounting',
  'compliance',
  'stock-transfers',
  'warehouse',
  'reports',
  'notifications',
  'approvals',
  'barcode-print',
  'settings',
  'api-access',
  'upgrade',
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

/**
 * Version of the module key contract. Tenant extensions (#196) name the registry
 * version they were written against; bump this when a module key is renamed or
 * removed, so extensions that require it are refused instead of breaking.
 */
export const MODULE_REGISTRY_VERSION = 1;

export interface ModuleDefinition {
  key: ModuleKey;
  label: string;
  description: string;
  sidebarSection: SidebarSectionId;
  /** The app its pages belong to (`shared`: header and global pages). */
  app: ModuleApp;
  /** Other apps that also show pages of this module (account statements, a Reports page, sit under Accounting). */
  alsoInApps: AppId[];
  sidebarPath: string;
  /** Key in the web app's `menuIcons` map. */
  sidebarIcon: string;
  /** False for modules reached from the header or settings rather than the sidebar. */
  inSidebar: boolean;
  requireOrgAdmin: boolean;
  defaultEnabled: boolean;
  /** Core modules a tenant config may never disable. */
  alwaysEnabled: boolean;
  planGate: PlanFeature | null;
  requiredPermission: string | null;
  /** Narrower permissions that open a part of the module, so holding one of them is enough to use it. */
  orPermissions: string[];
  dependsOn: ModuleKey[];
  configSchema: z.ZodType<ModuleSettings>;
  defaults: ModuleSettings;
  shopOverridable: (keyof ModuleSettings)[];
  customizableFields: string[];
  lockedMandatoryFields: string[];
  supportsCustomFields: boolean;
  supportsWorkflows: boolean;
}

export type ModuleSettings = {
  mandatoryFields: string[];
  hiddenFields: string[];
  label?: string;
};

/**
 * Settings every module shares. Field lists are limited to `customizableFields`,
 * so a locked mandatory field can never be named in `hiddenFields`.
 */
export function moduleSettingsSchema(
  customizableFields: readonly string[],
  lockedMandatoryFields: readonly string[] = [],
): z.ZodType<ModuleSettings> {
  const field = customizableFields.length
    ? z.enum(customizableFields as [string, ...string[]])
    : z.never();
  return z
    .strictObject({
      mandatoryFields: z.array(field),
      hiddenFields: z.array(field),
      label: z.string().trim().min(1).max(40).optional(),
    })
    .superRefine((settings, ctx) => {
      const mandatory = new Set(settings.mandatoryFields);
      const locked = new Set(lockedMandatoryFields);
      for (const hidden of settings.hiddenFields) {
        if (locked.has(hidden) || mandatory.has(hidden)) {
          ctx.addIssue({
            code: 'custom',
            path: ['hiddenFields'],
            message: `"${hidden}" is mandatory and cannot be hidden`,
          });
        }
      }
    });
}

const DEFAULT_SETTINGS: ModuleSettings = { mandatoryFields: [], hiddenFields: [] };

type ModuleInput = Pick<
  ModuleDefinition,
  'label' | 'description' | 'sidebarSection' | 'sidebarPath' | 'sidebarIcon'
> &
  Partial<Omit<ModuleDefinition, 'key' | 'configSchema' | 'defaults'>>;

function defineModule(key: ModuleKey, input: ModuleInput): ModuleDefinition {
  const customizableFields = input.customizableFields ?? [];
  const lockedMandatoryFields = input.lockedMandatoryFields ?? [];
  return {
    key,
    app: 'inventory',
    alsoInApps: [],
    inSidebar: true,
    requireOrgAdmin: false,
    defaultEnabled: true,
    alwaysEnabled: false,
    planGate: null,
    requiredPermission: null,
    orPermissions: [],
    dependsOn: [],
    shopOverridable: [],
    supportsCustomFields: false,
    supportsWorkflows: false,
    ...input,
    customizableFields,
    lockedMandatoryFields,
    configSchema: moduleSettingsSchema(customizableFields, lockedMandatoryFields),
    defaults: DEFAULT_SETTINGS,
  };
}

// Field lists are filled in per module as its write APIs start enforcing them;
// an empty list means the module has no customizable standard fields yet.
export const MODULE_REGISTRY: Readonly<Record<ModuleKey, ModuleDefinition>> = {
  dashboard: defineModule('dashboard', {
    label: 'Dashboard',
    description: 'Company overview and key metrics',
    sidebarSection: 'overview',
    sidebarPath: '/dashboard',
    sidebarIcon: 'dashboard',
    requireOrgAdmin: true,
  }),
  companies: defineModule('companies', {
    app: 'admin',
    label: 'Companies',
    description: 'Company profile and legal details',
    sidebarSection: 'master-data',
    sidebarPath: '/companies',
    sidebarIcon: 'companies',
    inSidebar: false,
    // Most screens read the company profile and shop list; disabling them would break the app shell.
    alwaysEnabled: true,
    requiredPermission: 'company:read',
  }),
  plants: defineModule('plants', {
    app: 'admin',
    label: 'Plants',
    description: 'Stores, plants and branches',
    sidebarSection: 'master-data',
    sidebarPath: '/plants',
    sidebarIcon: 'plants',
    inSidebar: false,
    // Most screens read the company profile and shop list; disabling them would break the app shell.
    alwaysEnabled: true,
    requiredPermission: 'shop:read',
    orPermissions: ['store:read'],
  }),
  'storage-locations': defineModule('storage-locations', {
    label: 'Storage Locations',
    description: 'Bins, racks and storage areas within a plant',
    sidebarSection: 'master-data',
    sidebarPath: '/storage-locations',
    sidebarIcon: 'storageLocations',
    requiredPermission: 'storage_location:read',
  }),
  products: defineModule('products', {
    label: 'Products',
    description: 'Product catalogue, pricing and tax details',
    sidebarSection: 'master-data',
    sidebarPath: '/products',
    sidebarIcon: 'products',
    requiredPermission: 'product:read',
    customizableFields: ['hsnCode', 'materialGroup', 'drawingReference', 'brand'],
    lockedMandatoryFields: ['productCode', 'description', 'uom', 'category'],
    supportsCustomFields: true,
  }),
  // B2.1: price lists and pricing rules. Off until a tenant prices by list or rule.
  pricing: defineModule('pricing', {
    label: 'Pricing',
    description: 'Price lists, item prices and pricing rules',
    sidebarSection: 'master-data',
    sidebarPath: '/pricing',
    sidebarIcon: 'pricing',
    defaultEnabled: false,
    planGate: 'pricing',
    requiredPermission: 'product:read',
    dependsOn: ['products'],
  }),
  suppliers: defineModule('suppliers', {
    label: 'Suppliers',
    description: 'Supplier master and vendor profiles',
    sidebarSection: 'master-data',
    sidebarPath: '/suppliers',
    sidebarIcon: 'suppliers',
    requiredPermission: 'supplier:read',
    supportsCustomFields: true,
  }),
  customers: defineModule('customers', {
    label: 'Customers',
    description: 'Customer master and contacts',
    sidebarSection: 'master-data',
    sidebarPath: '/customers',
    sidebarIcon: 'customers',
    requiredPermission: 'shop:read',
    supportsCustomFields: true,
  }),
  // HR (employees): the staff master. Data-only records; a login may be linked, never required.
  employees: defineModule('employees', {
    app: 'hr',
    label: 'Employees',
    description: 'Employee master — staff details, departments and pay basics',
    sidebarSection: 'master-data',
    sidebarPath: '/employees',
    sidebarIcon: 'employees',
    requiredPermission: 'employee:read',
  }),
  // B2.2: customer groups, territories and sales persons. Off until a company groups its customers.
  'crm-groups': defineModule('crm-groups', {
    label: 'Customer groups',
    description: 'Customer groups, territories and sales persons',
    sidebarSection: 'master-data',
    sidebarPath: '/customer-groups',
    sidebarIcon: 'customerGroups',
    defaultEnabled: false,
    planGate: 'customer_groups',
    requiredPermission: 'shop:read',
    dependsOn: ['customers'],
  }),
  // CRM (#1091): its own app, on for every workspace since 2027-01-01. No plan gate is set yet. What is on inside it: crm-setup.schema.ts.
  crm: defineModule('crm', {
    label: 'Leads',
    description: 'Enquiries, follow-ups and turning leads into customers',
    app: 'crm',
    sidebarSection: 'sales-finance',
    sidebarPath: '/crm/leads',
    sidebarIcon: 'leads',
    requiredPermission: 'crm_lead:read',
    dependsOn: ['customers'],
  }),
  rfqs: defineModule('rfqs', {
    label: 'Quote Requests',
    description: 'Requests for quotation sent to suppliers',
    sidebarSection: 'procurement',
    sidebarPath: '/rfqs',
    sidebarIcon: 'rfqs',
    planGate: 'rfqs',
    requiredPermission: 'rfq:read',
    dependsOn: ['products', 'suppliers'],
    supportsWorkflows: true,
  }),
  contracts: defineModule('contracts', {
    label: 'Contracts',
    description: 'Supplier contracts and agreed rates',
    sidebarSection: 'procurement',
    sidebarPath: '/contracts',
    sidebarIcon: 'contracts',
    planGate: 'contracts',
    requiredPermission: 'contract:read',
    dependsOn: ['suppliers'],
  }),
  'purchase-orders': defineModule('purchase-orders', {
    label: 'Purchase Orders',
    description: 'Procurement purchase orders',
    sidebarSection: 'procurement',
    sidebarPath: '/purchase-orders',
    sidebarIcon: 'purchaseOrders',
    planGate: 'purchase_orders',
    requiredPermission: 'purchase_order:read',
    dependsOn: ['products', 'suppliers'],
    customizableFields: ['remarks', 'contractId', 'rfqId', 'lineDescription', 'lineCategory'],
    lockedMandatoryFields: ['supplier', 'shopId', 'poDate', 'items'],
    supportsCustomFields: true,
    supportsWorkflows: true,
  }),
  'goods-receipts': defineModule('goods-receipts', {
    label: 'Receive Stock',
    description: 'Goods receipts into stock',
    sidebarSection: 'procurement',
    sidebarPath: '/goods-receipts',
    sidebarIcon: 'goodsReceipt',
    dependsOn: ['products'],
    supportsCustomFields: true,
    supportsWorkflows: true,
  }),
  // B3.7: off until a company sells goods tracked unit by unit (phones, appliances, tools).
  serials: defineModule('serials', {
    label: 'Serial Numbers',
    description: 'Track each unit of serialised products by its serial number, with its warranty and history',
    sidebarSection: 'operations',
    sidebarPath: '/serial-numbers',
    sidebarIcon: 'warehouseOps',
    inSidebar: false,
    defaultEnabled: false,
    planGate: 'serials',
    requiredPermission: 'shop:read',
    dependsOn: ['goods-receipts'],
  }),
  returns: defineModule('returns', {
    label: 'Return Stock',
    description: 'Customer and supplier returns',
    sidebarSection: 'procurement',
    sidebarPath: '/returns',
    sidebarIcon: 'goodsReturns',
    requiredPermission: 'shop:read',
    dependsOn: ['products'],
  }),
  'supplier-portal': defineModule('supplier-portal', {
    label: 'Supplier Portal',
    description: 'Supplier self-service quotes and acknowledgements',
    sidebarSection: 'procurement',
    sidebarPath: '/supplier-portal',
    sidebarIcon: 'supplierPortal',
    planGate: 'supplier_portal',
    requiredPermission: 'supplier:read',
    dependsOn: ['suppliers'],
  }),
  'supplier-bills': defineModule('supplier-bills', {
    app: 'accounting',
    label: 'Supplier Bills',
    description: 'Bills received from suppliers',
    sidebarSection: 'procurement',
    sidebarPath: '/supplier-bills',
    sidebarIcon: 'supplierBills',
    requiredPermission: 'shop:read',
    dependsOn: ['suppliers'],
  }),
  'supplier-payments': defineModule('supplier-payments', {
    app: 'accounting',
    label: 'Supplier Payments',
    description: 'Payments made against supplier bills',
    sidebarSection: 'procurement',
    sidebarPath: '/supplier-payments',
    sidebarIcon: 'supplierPayments',
    requiredPermission: 'shop:read',
    dependsOn: ['supplier-bills'],
  }),
  'sales-quotations': defineModule('sales-quotations', {
    label: 'Sales Quotations',
    description: 'Quotations sent to customers',
    sidebarSection: 'sales-finance',
    sidebarPath: '/quotations',
    sidebarIcon: 'salesQuotations',
    planGate: 'sales_quotations',
    requiredPermission: 'shop:read',
    dependsOn: ['products', 'customers'],
    supportsWorkflows: true,
  }),
  sales: defineModule('sales', {
    label: 'Sales Orders',
    description: 'Customer sales orders',
    sidebarSection: 'sales-finance',
    sidebarPath: '/sales',
    sidebarIcon: 'sales',
    planGate: 'sales_orders',
    requiredPermission: 'shop:read',
    dependsOn: ['products', 'customers'],
    customizableFields: ['expectedDate', 'remarks'],
    lockedMandatoryFields: ['customerId', 'items'],
    supportsCustomFields: true,
  }),
  // B3.5: off until a company wants stock held for confirmed orders (and, later, delivery notes and pick lists).
  dispatch: defineModule('dispatch', {
    label: 'Dispatch',
    description: 'Reserve stock for confirmed sales orders, then pick and deliver it',
    sidebarSection: 'sales-finance',
    sidebarPath: '/dispatch',
    sidebarIcon: 'sales',
    inSidebar: false,
    defaultEnabled: false,
    planGate: 'dispatch',
    requiredPermission: 'shop:read',
    dependsOn: ['sales'],
  }),
  'goods-issues': defineModule('goods-issues', {
    label: 'Send Stock',
    description: 'Goods issues out of stock',
    sidebarSection: 'sales-finance',
    sidebarPath: '/goods-issues',
    sidebarIcon: 'goodsIssue',
    requiredPermission: 'goods_issue:read',
    dependsOn: ['products'],
    supportsCustomFields: true,
  }),
  invoices: defineModule('invoices', {
    app: 'accounting',
    label: 'Invoices',
    description: 'GST invoices to customers',
    sidebarSection: 'sales-finance',
    sidebarPath: '/invoices',
    sidebarIcon: 'invoices',
    planGate: 'invoices',
    requiredPermission: 'shop:read',
    dependsOn: ['customers'],
    customizableFields: ['dueDate', 'remarks'],
    // totalValue is not entered when the invoice has lines or comes from a sales
    // order (the server works it out), so it is not a mandatory input.
    lockedMandatoryFields: ['customerId'],
    supportsCustomFields: true,
    supportsWorkflows: true,
  }),
  'eway-bills': defineModule('eway-bills', {
    app: 'compliance',
    label: 'E-Way Bills',
    description: 'E-way bills for invoiced shipments',
    sidebarSection: 'sales-finance',
    sidebarPath: '/eway-bills',
    sidebarIcon: 'ewayBills',
    planGate: 'eway_bills',
    requiredPermission: 'shop:read',
    // Not tied to invoices: e-way bills are also made by hand (and later from delivery notes);
    // making one from an invoice is offered only when invoices are usable.
  }),
  payments: defineModule('payments', {
    app: 'accounting',
    label: 'Payments',
    description: 'Customer payments allocated to invoices',
    sidebarSection: 'sales-finance',
    sidebarPath: '/payments',
    sidebarIcon: 'payments',
    planGate: 'payments',
    requiredPermission: 'shop:read',
    dependsOn: ['invoices'],
  }),
  // Off until a tenant chooses to keep its books here; turning the module on
  // does not start posting (that waits for the books to be activated).
  accounting: defineModule('accounting', {
    app: 'accounting',
    label: 'Accounting',
    description: 'Chart of accounts, journals, ledgers and financial statements',
    sidebarSection: 'accounting',
    sidebarPath: '/accounting',
    sidebarIcon: 'accounting',
    planGate: 'accounting',
    requiredPermission: 'accounting:read',
  }),
  // GST and TDS (module partition): GST set-up, registers and returns, e-invoicing and bills of
  // entry work without the books. TDS is part of it and needs the books as well, so its routes
  // say @RequiresModule('compliance', 'accounting'); a `dependsOn` would refuse to publish for
  // every company that has accounting off. E-way bills keep their own module, so the Compliance
  // app is hidden only when both are off. On for everyone: a published config without the key
  // reads as this default. Its routes keep their /accounting/... paths.
  compliance: defineModule('compliance', {
    app: 'compliance',
    label: 'GST & TDS',
    description: 'GST set-up, registers and returns, e-invoicing, bills of entry and TDS',
    sidebarSection: 'accounting',
    sidebarPath: '/compliance',
    sidebarIcon: 'invoices',
    // Reached from the Compliance app; the default sidebar is unchanged.
    inSidebar: false,
    requiredPermission: 'compliance:read',
  }),
  'stock-transfers': defineModule('stock-transfers', {
    label: 'Stock Transfers',
    description: 'Transfers between plants and storage locations',
    sidebarSection: 'operations',
    sidebarPath: '/stock-transfers',
    sidebarIcon: 'stockTransfers',
    requiredPermission: 'stock_transfer:read',
    dependsOn: ['storage-locations'],
    supportsWorkflows: true,
  }),
  warehouse: defineModule('warehouse', {
    label: 'Warehouse',
    description: 'Warehouse operations and stock by location',
    sidebarSection: 'operations',
    sidebarPath: '/warehouse',
    sidebarIcon: 'warehouseOps',
    requiredPermission: 'report:view',
    orPermissions: ['stock:read'],
    dependsOn: ['storage-locations'],
  }),
  reports: defineModule('reports', {
    // Its own app in the launcher; account statements stay under Accounting.
    app: 'reports',
    alsoInApps: ['accounting'],
    label: 'Reports',
    description: 'Inventory, sales and finance reports',
    sidebarSection: 'operations',
    sidebarPath: '/reports',
    sidebarIcon: 'reports',
    planGate: 'reports',
    requiredPermission: 'report:view',
  }),
  notifications: defineModule('notifications', {
    app: 'shared',
    label: 'Notifications',
    description: 'In-app alerts and notification history',
    sidebarSection: 'operations',
    sidebarPath: '/notifications',
    sidebarIcon: 'notifications',
    inSidebar: false,
    // What people have to be told reaches them here.
    alwaysEnabled: true,
    requiredPermission: 'report:view',
  }),
  approvals: defineModule('approvals', {
    app: 'shared',
    label: 'Approvals',
    description: 'Pending approval requests',
    sidebarSection: 'operations',
    sidebarPath: '/approvals',
    sidebarIcon: 'approvals',
    requiredPermission: 'shop:read',
  }),
  'barcode-print': defineModule('barcode-print', {
    label: 'Print Labels',
    description: 'Barcode and label printing',
    sidebarSection: 'operations',
    sidebarPath: '/barcode-print',
    sidebarIcon: 'printLabels',
    dependsOn: ['products'],
  }),
  settings: defineModule('settings', {
    app: 'admin',
    label: 'Settings',
    description: 'Company settings and preferences',
    sidebarSection: 'operations',
    sidebarPath: '/settings',
    sidebarIcon: 'settings',
    inSidebar: false,
    alwaysEnabled: true,
  }),
  'api-access': defineModule('api-access', {
    app: 'admin',
    label: 'API Access',
    description: 'API keys for your own systems to call the API as a person, limited to chosen permissions',
    sidebarSection: 'operations',
    sidebarPath: '/settings/api-keys',
    sidebarIcon: 'settings',
    inSidebar: false,
    defaultEnabled: false,
    planGate: 'api',
    requiredPermission: 'api:manage',
  }),
  upgrade: defineModule('upgrade', {
    app: 'admin',
    label: 'Upgrade',
    description: 'Plans and subscription billing',
    sidebarSection: 'operations',
    sidebarPath: '/upgrade',
    sidebarIcon: 'upgrade',
    inSidebar: false,
    alwaysEnabled: true,
    requiredPermission: 'billing:manage',
  }),
};

export function isModuleKey(value: string): value is ModuleKey {
  return Object.prototype.hasOwnProperty.call(MODULE_REGISTRY, value);
}

export type SidebarEntry = {
  label: string;
  path: string;
  icon: string;
  permission: string | null;
  requireOrgAdmin: boolean;
};

/**
 * Sidebar sections derived from the given modules, in registry order; empty
 * sections are dropped. By default, the modules a company has with no config
 * (off-by-default modules such as accounting are left out).
 */
export function deriveSidebar(
  modules: readonly ModuleDefinition[] = MODULE_KEYS.map((key) => MODULE_REGISTRY[key]).filter((mod) => mod.defaultEnabled),
): { id: SidebarSectionId; title: string; children: SidebarEntry[] }[] {
  return SIDEBAR_SECTIONS.map(({ id, title }) => ({
    id,
    title,
    children: modules
      .filter((mod) => mod.inSidebar && mod.sidebarSection === id)
      .map((mod) => ({
        label: mod.label,
        path: mod.sidebarPath,
        icon: mod.sidebarIcon,
        permission: mod.requiredPermission,
        requireOrgAdmin: mod.requireOrgAdmin,
      })),
  })).filter((section) => section.children.length > 0);
}
