import type { LucideIcon } from '@/components/ui/icons';
import {
  Crown,
  Settings,
  UserCog,
  User,
  Eye,
  Truck,
  ClipboardList,
  ShoppingCart,
  Users,
  Wallet,
} from '@/components/ui/icons';

export type AccessLevel = 'full' | 'partial' | 'none';

export type RoleCapability = {
  label: string;
  level: AccessLevel;
};

export type SystemRoleDefinition = {
  name: SystemRoleName;
  title: string;
  description: string;
  accessTier: string;
  accessBadgeClass: string;
  icon: LucideIcon;
  iconClass: string;
  capabilities: RoleCapability[];
};

export type MatrixRow = {
  id: string;
  label: string;
  levels: Record<SystemRoleName, AccessLevel>;
};

export type SystemRoleName =
  | 'OWNER'
  | 'ADMIN'
  | 'INVENTORY_MANAGER'
  | 'PURCHASE_MANAGER'
  | 'SALES'
  | 'EMPLOYEE'
  | 'WAREHOUSE_STAFF'
  | 'VIEWER'
  | 'VENDOR'
  | 'ACCOUNTANT'
  | 'SUPERVISOR';

export const SYSTEM_ROLE_ORDER: SystemRoleName[] = [
  'OWNER',
  'ADMIN',
  'INVENTORY_MANAGER',
  'PURCHASE_MANAGER',
  'ACCOUNTANT',
  'SALES',
  'EMPLOYEE',
  'WAREHOUSE_STAFF',
  'SUPERVISOR',
  'VIEWER',
  'VENDOR',
];

export const SYSTEM_ROLES: SystemRoleDefinition[] = [
  {
    name: 'OWNER',
    title: 'Owner',
    description: 'Full platform control',
    accessTier: 'Super access',
    accessBadgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
    icon: Crown,
    iconClass: 'text-emerald-600 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-500/10 dark:border-emerald-500/30',
    capabilities: [
      { label: 'Stock management', level: 'full' },
      { label: 'User & role mgmt', level: 'full' },
      { label: 'Billing & plan', level: 'full' },
      { label: 'Audit logs', level: 'full' },
    ],
  },
  {
    name: 'ADMIN',
    title: 'Admin',
    description: 'Org-level configuration',
    accessTier: 'High access',
    accessBadgeClass: 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30',
    icon: Settings,
    iconClass: 'text-blue-600 bg-blue-50 border-blue-200 dark:text-blue-400 dark:bg-blue-500/10 dark:border-blue-500/30',
    capabilities: [
      { label: 'Stock management', level: 'full' },
      { label: 'User & role mgmt', level: 'full' },
      { label: 'Billing & plan', level: 'none' },
      { label: 'Audit logs', level: 'full' },
    ],
  },
  {
    name: 'INVENTORY_MANAGER',
    title: 'Inventory manager',
    description: 'Warehouse operations',
    accessTier: 'Ops access',
    accessBadgeClass: 'bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30',
    icon: UserCog,
    iconClass: 'text-violet-600 bg-violet-50 border-violet-200 dark:text-violet-400 dark:bg-violet-500/10 dark:border-violet-500/30',
    capabilities: [
      { label: 'Stock management', level: 'full' },
      { label: 'User & role mgmt', level: 'none' },
      { label: 'Purchase orders', level: 'partial' },
      { label: 'Reports & analytics', level: 'full' },
    ],
  },
  {
    name: 'PURCHASE_MANAGER',
    title: 'Purchase manager',
    description: 'Procurement and supplier workflows',
    accessTier: 'Procurement',
    accessBadgeClass: 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
    icon: ClipboardList,
    iconClass: 'text-sky-600 bg-sky-50 border-sky-200 dark:text-sky-400 dark:bg-sky-500/10 dark:border-sky-500/30',
    capabilities: [
      { label: 'Suppliers & RFQs', level: 'full' },
      { label: 'Purchase orders', level: 'full' },
      { label: 'Stock movements', level: 'none' },
      { label: 'User management', level: 'none' },
    ],
  },
  {
    name: 'ACCOUNTANT',
    title: 'Accountant',
    description: 'Books, payments, banking and tax',
    accessTier: 'Finance',
    accessBadgeClass: 'bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30',
    icon: Wallet,
    iconClass: 'text-teal-600 bg-teal-50 border-teal-200 dark:text-teal-400 dark:bg-teal-500/10 dark:border-teal-500/30',
    capabilities: [
      { label: 'Accounting & books', level: 'full' },
      { label: 'Reports & exports', level: 'full' },
      { label: 'Stock movements', level: 'none' },
      { label: 'User management', level: 'none' },
    ],
  },
  {
    name: 'SALES',
    title: 'Sales',
    description: 'Quotations and order fulfillment',
    accessTier: 'Sales ops',
    accessBadgeClass: 'bg-muted text-primary border-border',
    icon: ShoppingCart,
    iconClass: 'text-primary bg-muted border-border',
    capabilities: [
      { label: 'Quotations', level: 'full' },
      { label: 'Dispatch orders', level: 'full' },
      { label: 'Procurement approve', level: 'none' },
      { label: 'Master data edits', level: 'none' },
    ],
  },
  {
    name: 'EMPLOYEE',
    title: 'Employee',
    description: 'Read-only plant access',
    accessTier: 'Read only',
    accessBadgeClass: 'bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30',
    icon: Users,
    iconClass: 'text-teal-600 bg-teal-50 border-teal-200 dark:text-teal-400 dark:bg-teal-500/10 dark:border-teal-500/30',
    capabilities: [
      { label: 'View products', level: 'full' },
      { label: 'View plant info', level: 'full' },
      { label: 'Stock movements', level: 'none' },
      { label: 'Reports & analytics', level: 'none' },
    ],
  },
  {
    name: 'WAREHOUSE_STAFF',
    title: 'Warehouse staff',
    description: 'Day-to-day stock ops',
    accessTier: 'Limited ops',
    accessBadgeClass: 'bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    icon: User,
    iconClass: 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-500/10 dark:border-amber-500/30',
    capabilities: [
      { label: 'Receive stock', level: 'full' },
      { label: 'Dispatch orders', level: 'full' },
      { label: 'Count stock and ask for goods', level: 'full' },
      { label: 'Edit product data', level: 'none' },
      { label: 'Reports & analytics', level: 'none' },
    ],
  },
  {
    name: 'SUPERVISOR',
    title: 'Supervisor',
    description: 'Guest house stock, buying and the till, without invoices and sales reports',
    accessTier: 'No sales reports',
    accessBadgeClass: 'bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    icon: UserCog,
    iconClass: 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-500/10 dark:border-amber-500/30',
    capabilities: [
      { label: 'Receive, issue & count stock', level: 'full' },
      { label: 'Purchase orders', level: 'partial' },
      { label: 'Invoices & sales reports', level: 'none' },
      { label: 'Point of sale', level: 'full' },
    ],
  },
  {
    name: 'VIEWER',
    title: 'Viewer / auditor',
    description: 'Read-only access',
    accessTier: 'Read only',
    accessBadgeClass: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-muted dark:text-slate-300 dark:border-border',
    icon: Eye,
    iconClass: 'text-slate-600 bg-slate-50 border-slate-200 dark:text-slate-400 dark:bg-muted/40 dark:border-border',
    capabilities: [
      { label: 'View stock levels', level: 'full' },
      { label: 'View reports', level: 'full' },
      { label: 'Edit anything', level: 'none' },
      { label: 'Export data', level: 'partial' },
    ],
  },
  {
    name: 'VENDOR',
    title: 'Vendor / supplier',
    description: 'External portal access',
    accessTier: 'Portal only',
    accessBadgeClass: 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30',
    icon: Truck,
    iconClass: 'text-orange-600 bg-orange-50 border-orange-200 dark:text-orange-400 dark:bg-orange-500/10 dark:border-orange-500/30',
    capabilities: [
      { label: 'Submit PO fulfillment', level: 'full' },
      { label: 'View own orders', level: 'full' },
      { label: 'Internal stock data', level: 'none' },
      { label: 'User management', level: 'none' },
    ],
  },
];

const noneForNew: Record<'PURCHASE_MANAGER' | 'SALES' | 'EMPLOYEE' | 'ACCOUNTANT', AccessLevel> = {
  PURCHASE_MANAGER: 'none',
  SALES: 'none',
  EMPLOYEE: 'none',
  ACCOUNTANT: 'none',
};

/** What a guest house supervisor may do, by row; a row that is not here is 'none'. */
const SUPERVISOR_LEVELS: Record<string, AccessLevel> = {
  point_of_sale: 'full',
  view_stock: 'full',
  receive_stock: 'full',
  dispatch_orders: 'partial',
  create_po: 'partial',
};

const MATRIX_ROWS: Array<Omit<MatrixRow, 'levels'> & { levels: Record<Exclude<SystemRoleName, 'SUPERVISOR'>, AccessLevel> }> = [
  {
    id: 'point_of_sale',
    label: 'Point of sale',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'full',
      ...noneForNew,
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'sales_bills',
    label: 'Invoices & sales reports',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'full',
      PURCHASE_MANAGER: 'partial',
      SALES: 'full',
      EMPLOYEE: 'partial',
      ACCOUNTANT: 'full',
      WAREHOUSE_STAFF: 'partial',
      VIEWER: 'partial',
      VENDOR: 'none',
    },
  },
  {
    id: 'hr_employees',
    label: 'Staff & employee records',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'partial',
      PURCHASE_MANAGER: 'none',
      SALES: 'none',
      EMPLOYEE: 'none',
      ACCOUNTANT: 'partial',
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'hr_payroll',
    label: 'Salaries & payroll',
    levels: {
      OWNER: 'full',
      ADMIN: 'none',
      INVENTORY_MANAGER: 'none',
      PURCHASE_MANAGER: 'none',
      SALES: 'none',
      EMPLOYEE: 'none',
      ACCOUNTANT: 'partial',
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'view_stock',
    label: 'View stock levels',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'full',
      PURCHASE_MANAGER: 'full',
      SALES: 'full',
      EMPLOYEE: 'partial',
      ACCOUNTANT: 'full',
      WAREHOUSE_STAFF: 'full',
      VIEWER: 'full',
      VENDOR: 'none',
    },
  },
  {
    id: 'edit_products',
    label: 'Add / edit products',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'full',
      ...noneForNew,
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'receive_stock',
    label: 'Receive stock',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'full',
      ...noneForNew,
      WAREHOUSE_STAFF: 'full',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'dispatch_orders',
    label: 'Dispatch orders',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'full',
      PURCHASE_MANAGER: 'none',
      SALES: 'full',
      EMPLOYEE: 'none',
      ACCOUNTANT: 'none',
      WAREHOUSE_STAFF: 'full',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'crm_leads',
    label: 'Leads & follow-ups',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'none',
      ...noneForNew,
      SALES: 'partial',
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'create_po',
    label: 'Create purchase orders',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'partial',
      PURCHASE_MANAGER: 'full',
      SALES: 'none',
      EMPLOYEE: 'none',
      ACCOUNTANT: 'none',
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'approve_po',
    label: 'Approve purchase orders',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'none',
      PURCHASE_MANAGER: 'full',
      SALES: 'none',
      EMPLOYEE: 'none',
      ACCOUNTANT: 'none',
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'vendor_portal',
    label: 'Vendor portal access',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'partial',
      ...noneForNew,
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'full',
    },
  },
  {
    id: 'reports',
    label: 'Reports & analytics',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'full',
      PURCHASE_MANAGER: 'full',
      SALES: 'partial',
      EMPLOYEE: 'none',
      ACCOUNTANT: 'full',
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'full',
      VENDOR: 'none',
    },
  },
  {
    id: 'export_data',
    label: 'Export data',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'full',
      PURCHASE_MANAGER: 'full',
      SALES: 'none',
      EMPLOYEE: 'none',
      ACCOUNTANT: 'full',
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'partial',
      VENDOR: 'none',
    },
  },
  {
    id: 'manage_users',
    label: 'Manage users & roles',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'none',
      ...noneForNew,
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'api_integrations',
    label: 'API & integrations',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'none',
      ...noneForNew,
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'billing',
    label: 'Billing & subscription',
    levels: {
      OWNER: 'full',
      ADMIN: 'none',
      INVENTORY_MANAGER: 'none',
      ...noneForNew,
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'audit_logs',
    label: 'Audit logs',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'none',
      ...noneForNew,
      ACCOUNTANT: 'full',
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'accounting',
    label: 'Accounting & books',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'none',
      ...noneForNew,
      ACCOUNTANT: 'full',
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
  {
    id: 'compliance',
    label: 'GST & TDS',
    levels: {
      OWNER: 'full',
      ADMIN: 'full',
      INVENTORY_MANAGER: 'none',
      ...noneForNew,
      ACCOUNTANT: 'full',
      WAREHOUSE_STAFF: 'none',
      VIEWER: 'none',
      VENDOR: 'none',
    },
  },
];

export const PERMISSION_MATRIX: MatrixRow[] = MATRIX_ROWS.map((row) => ({
  ...row,
  levels: { ...row.levels, SUPERVISOR: SUPERVISOR_LEVELS[row.id] ?? 'none' },
}));

/** Every permission a role can hold, so that each one can be switched on or off in the advanced editor (SYSTEM_PERMISSIONS in the API). */
export const PERMISSION_OPTIONS = [
  'company:read',
  'company:write',
  'shop:read',
  'shop:write',
  'store:read',
  'stock:read',
  'stock_count:write',
  'material_request:read',
  'material_request:write',
  'pos:sell',
  'contract:read',
  'contract:write',
  'stock_transfer:read',
  'stock_transfer:create',
  'onboarding:manage',
  'data_import:read',
  'data_import:write',
  'data_import:rollback',
  'storage_location:read',
  'storage_location:write',
  'product:read',
  'product:write',
  'supplier:read',
  'supplier:write',
  'employee:read',
  'employee:write',
  'employee:private',
  'payroll:read',
  'payroll:manage',
  'attendance:private',
  'rfq:read',
  'rfq:write',
  'quote:read',
  'quote:write',
  'goods_receipt:create',
  'goods_receipt:read',
  'goods_issue:create',
  'goods_issue:read',
  'damage:create',
  'inventory_lot:manage',
  'damage:read',
  'purchase_order:create',
  'purchase_order:read',
  'purchase_order:approve',
  'report:view',
  'report:export',
  'user:manage',
  'audit_log:read',
  'api:manage',
  'billing:manage',
  'vendor_portal:access',
  'crm_lead:read',
  'crm_lead:write',
  'crm_lead:manage',
  'crm_lead:company',
  'crm_lead:convert',
  'crm_lead:quote',
  'crm_lead:import',
  'crm_lead:export',
  'crm_config:write',
  'accounting:read',
  'accounting:post',
  'accounting:approve',
  'accounting:close',
  'accounting:bank',
  'accounting:tax',
  'accounting:report',
  'compliance:read',
  'compliance:report',
  'compliance:write',
  'settings:read',
  'settings:write',
  'roles:manage',
  'security:manage',
  'billing:write',
  'eway_bill:write',
  'pricing:override',
  'returns:no_bill',
];

/**
 * Readable names for permissions whose string alone does not say what they allow
 * (B1.4). The role editor shows the name and keeps the string beside it.
 */
export const PERMISSION_TITLES: Record<string, string> = {
  'company:read': 'See the company profile',
  'company:write': 'Change the company profile',
  // These three open sales, so they say so: a role that must not see sales has none of them.
  'shop:read': 'See stores, customers, sales orders, invoices, payments and supplier bills (includes sales)',
  'shop:write': 'Sell at the till and change stores, customers, sales and bills (includes sales)',
  'report:view': 'See reports, the dashboard and stock levels (includes sales totals)',
  'report:export': 'Download reports (includes sales)',
  'store:read': 'See the list of stores, without sales (also held with shop:read)',
  'stock:read': 'See stock levels, low stock, expiry and stock counts, without sales (also held with report:view)',
  'stock_count:write': 'Start, count and send stock counts; somebody else approves (also held with shop:write)',
  'material_request:read': 'See material requests (also held with shop:read)',
  'material_request:write': 'Raise and send material requests (also held with shop:write)',
  'pos:sell': 'Sell at the till and change its menu prices; sees the totals of the open shift, no past bills or reports (also held with shop:write)',
  'storage_location:read': 'See storage areas',
  'storage_location:write': 'Add and change storage areas',
  'product:read': 'See products and their prices',
  'product:write': 'Add and change products and their prices',
  'supplier:read': 'See suppliers',
  'supplier:write': 'Add and change suppliers',
  'contract:read': 'See supplier agreements',
  'contract:write': 'Add and change supplier agreements',
  'rfq:read': 'See price requests to suppliers and the prices they offered',
  'rfq:write': 'Create and send price requests to suppliers',
  'quote:read': 'See the prices suppliers offered (also held with rfq:read)',
  'quote:write': 'Record and change the prices suppliers offered',
  'purchase_order:read': 'See purchase orders',
  'purchase_order:create': 'Create and change purchase orders',
  'purchase_order:approve': 'Approve purchase orders',
  'goods_receipt:read': 'See goods receipts',
  'goods_receipt:create': 'Receive goods',
  'goods_issue:read': 'See goods issues',
  'goods_issue:create': 'Issue goods',
  'stock_transfer:read': 'See stock moves between stores',
  'stock_transfer:create': 'Move stock between stores',
  'damage:read': 'See damaged stock',
  'damage:create': 'Record damaged stock',
  'inventory_lot:manage': 'Manage batches and expiry dates',
  'employee:read': 'See staff records',
  'employee:write': 'Add and change staff records',
  'onboarding:manage': 'Run the guided setup',
  'data_import:read': 'See data imports',
  'data_import:write': 'Import data from files',
  'data_import:rollback': 'Take an import back',
  'billing:manage': 'Manage the SoftDigit plan and its payments',
  'vendor_portal:access': 'Use the supplier portal as a supplier',
  'accounting:read': 'See the books',
  'accounting:bank': 'Bank accounts and reconciliation',
  'accounting:tax': 'Tax settings and entries in the books',
  'accounting:report': 'See the financial reports',
  'employee:private': 'See and change bank details, ID numbers and documents of staff (only the Owner can give this)',
  'payroll:read': 'See salaries, payslips and payroll runs (only the Owner can give this)',
  'payroll:manage': 'Change salaries; build, approve and pay payroll runs (only the Owner can give this)',
  'attendance:private': 'See the photos and map points of check-ins (only the Owner can give this)',
  // Which leads somebody sees is decided by the server: their own and unassigned ones, unless one of the two wider rights below is given.
  'crm_lead:read': 'See their own leads, and unassigned leads of their shops',
  'crm_lead:write': 'Add leads and work on them: calls, notes, follow-ups and status',
  'crm_lead:manage': 'See every lead of their shops, give leads to others and merge people',
  'crm_lead:company': 'See the leads of all shops and leads without a shop, and give a lead its shop',
  'crm_lead:convert': 'Turn a lead into a customer (without shop:write)',
  'crm_lead:quote': 'Create and send a quotation from a lead (without shop:write)',
  'crm_lead:import': 'Import leads from Excel or CSV, and take an import back',
  'crm_lead:export': 'Download the lead list, with phone numbers and emails',
  'crm_config:write': 'Change CRM settings: statuses, sources, fields and who receives which lead',
  'accounting:approve': 'Credit controller: approve entries above the limits and go over customer credit limits',
  'accounting:close': 'Close the books: lock periods and close fiscal years',
  'accounting:post': 'Post journal and payment entries',
  // For now each of these also comes with its accounting permission (read, report, tax), so say so.
  'compliance:read': 'See GST and TDS pages (also held by anyone who can read the books)',
  'compliance:report': 'Run GST registers, returns and TDS reports (also held with the accounting reports)',
  'compliance:write': 'Change GST and TDS set-up, file returns, record bills of entry (also held with accounting tax)',
  'settings:read': 'See Admin settings: organisation, locations, customization, automation, usage',
  'settings:write': 'Change Admin settings: form studio, templates, dashboard, regional, numbering, automation',
  'roles:manage': 'Edit what each role may do (only permissions you hold yourself, unless you are an admin)',
  'security:manage': 'Sessions and session rules, backups and support access',
  'user:manage': 'Manage users and their shop access',
  'api:manage': 'Integrations: connectors, API keys, webhooks and the secret vault',
  'audit_log:read': 'Read the audit log, email log and background jobs',
  'billing:write': 'Create and change invoices, credit notes, receipts, supplier bills and payments, and reverse receipts (without shop:write)',
  'eway_bill:write': 'Create, generate and cancel e-way bills (without shop:write)',
  'pricing:override': 'Change a price the price lists and pricing rules suggested on a quotation, order or invoice',
  'returns:no_bill': 'Take a customer return that names no bill (no GST is reversed and nothing is checked against a sale)',
};

export function accessLevelLabel(level: AccessLevel): string {
  if (level === 'full') return 'Full';
  if (level === 'partial') return 'Partial';
  return 'None';
}

export function accessLevelClass(level: AccessLevel): string {
  if (level === 'full') return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300';
  if (level === 'partial') return 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300';
  return 'bg-slate-100 text-slate-500 dark:bg-muted dark:text-slate-400';
}

/** The Supervisor role belongs to the Guest house template; the API refuses it elsewhere. */
export function rolesForTemplate(isGuestHouse: boolean): SystemRoleName[] {
  return SYSTEM_ROLE_ORDER.filter((role) => role !== 'SUPERVISOR' || isGuestHouse);
}

export function assignableRolesForActor(actorRole: string | null | undefined, isGuestHouse = false): SystemRoleName[] {
  const role = String(actorRole ?? '').toUpperCase();
  const roles = rolesForTemplate(isGuestHouse);
  if (role === 'OWNER') return roles;
  // An Accountant sees salaries, and only the Owner can give that. The API decides; this keeps a refused choice off the list.
  if (role === 'ADMIN') return roles.filter((r) => r !== 'OWNER' && r !== 'ACCOUNTANT');
  return [];
}
