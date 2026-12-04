/**
 * Every system permission a role can hold, as `prisma/seed.ts` grants them. Code
 * that must decide whether a permission name is real (tenant extension manifests,
 * #196) checks it here; `permission-catalog.spec.ts` keeps it equal to the seed.
 */
export const SYSTEM_PERMISSIONS = [
  'user:manage',
  'shop:read',
  'shop:write',
  'company:read',
  'company:write',
  'contract:read',
  'contract:write',
  'product:read',
  'product:write',
  'storage_location:read',
  'storage_location:write',
  'supplier:read',
  'supplier:write',
  'rfq:read',
  'rfq:write',
  'quote:read',
  'quote:write',
  'purchase_order:read',
  'purchase_order:create',
  'purchase_order:approve',
  'goods_receipt:read',
  'goods_receipt:create',
  'goods_issue:read',
  'goods_issue:create',
  'stock_transfer:read',
  'stock_transfer:create',
  'damage:read',
  'damage:create',
  'inventory_lot:manage',
  'report:view',
  'report:export',
  'audit_log:read',
  'api:manage',
  'billing:manage',
  'vendor_portal:access',
  // Tenant onboarding and initial data imports (E21).
  'onboarding:manage',
  'data_import:read',
  'data_import:write',
  'data_import:rollback',
  'accounting:read',
  'accounting:post',
  'accounting:approve',
  'accounting:close',
  'accounting:bank',
  'accounting:tax',
  'accounting:report',
  // Admin, split into narrow permissions (apps plan S8b). Users stay user:manage,
  // integrations stay api:manage and the audit trail stays audit_log:read.
  'settings:read',
  'settings:write',
  'roles:manage',
  'security:manage',
  // Billing without shop:write (apps plan S9, D4): invoices, credit notes, receipts,
  // supplier bills and payments. E-way bills are transport, so they have their own.
  'billing:write',
  'eway_bill:write',
  'pricing:override',
  // Reading supplier bills and supplier payments, apart from shop:read (ASVS V8.2.1).
  'supplier_bill:read',
  'supplier_payment:read',
  // Reading customer payments (receipts), apart from shop:read (ASVS V8.2.1); invoices stay on shop:read.
  'customer_payment:read',
] as const;

/**
 * Holding any of these opens the Admin app (apps plan S8b). audit_log:read is left
 * out on purpose: accountants hold it for the audit trail, not to administer.
 */
export const ADMIN_APP_PERMISSIONS = ['settings:read', 'user:manage', 'roles:manage', 'security:manage', 'api:manage', 'billing:manage'] as const;

export type SystemPermission = (typeof SYSTEM_PERMISSIONS)[number];

const KNOWN = new Set<string>(SYSTEM_PERMISSIONS);

export function isSystemPermission(value: string): value is SystemPermission {
  return KNOWN.has(value);
}

/** True when `held` (a user's effective permissions) includes `permission`, honouring the `*` wildcard. */
export function holdsPermission(held: ReadonlySet<string> | readonly string[], permission: string): boolean {
  const set = held instanceof Set ? held : new Set(held);
  return set.has('*') || set.has(permission);
}
