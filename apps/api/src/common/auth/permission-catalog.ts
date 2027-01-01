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
  // HR (employees): see the staff master (read) and add or edit it (write).
  'employee:read',
  'employee:write',
  // Bank and ID numbers of staff, salaries and payslips, and running payroll. See OWNER_GRANTED_PERMISSIONS.
  'employee:private',
  'payroll:read',
  'payroll:manage',
  // Photos and map points of check-ins. See OWNER_GRANTED_PERMISSIONS.
  'attendance:private',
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
  // Stock work without shop:read, shop:write or report:view, which also open sales bills and sales totals: the list of
  // stores, stock levels, counting stock, and asking for goods. See NARROW_STOCK_PERMISSIONS.
  'store:read',
  'stock:read',
  'stock_count:write',
  'material_request:read',
  'material_request:write',
  // Selling at the till without shop:write: the open shift and the menu with its prices, no past bills, past shifts or reports.
  'pos:sell',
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
  // Compliance (GST and TDS) apart from the books: see the pages, run registers and returns,
  // change the set-up and file. See COMPLIANCE_TWIN_OF for who holds them.
  'compliance:read',
  'compliance:report',
  'compliance:write',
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
  // A customer return that names no bill and no order: no GST is reversed and nothing is checked against a sale.
  'returns:no_bill',
  // CRM (#1091): own leads and unassigned ones of the shop; the whole shop, giving leads away and merging; every
  // shop and the leads without one; making a customer and a quotation from a lead, which needs no shop:write; the setup.
  'crm_lead:read',
  'crm_lead:write',
  'crm_lead:manage',
  'crm_lead:company',
  'crm_lead:convert',
  'crm_lead:quote',
  'crm_lead:import',
  'crm_lead:export',
  'crm_config:write',
] as const;

/**
 * Each opens part of what the wider permissions beside it open, for a role that must not see sales (Supervisor). Whoever
 * holds all the wider ones gets the narrow one too, here through the seed and on production through the migration
 * 20270825000100_supervisor_role, so nobody gains or loses a page.
 */
export const NARROW_STOCK_PERMISSIONS = {
  'store:read': ['shop:read'],
  'stock:read': ['shop:read', 'report:view'],
  'stock_count:write': ['shop:write'],
  'material_request:read': ['shop:read'],
  'material_request:write': ['shop:write'],
} as const satisfies Record<string, readonly string[]>;

/**
 * Holding any of these opens the Admin app (apps plan S8b). audit_log:read is left
 * out on purpose: accountants hold it for the audit trail, not to administer.
 */
export const ADMIN_APP_PERMISSIONS = ['settings:read', 'user:manage', 'roles:manage', 'security:manage', 'api:manage', 'billing:manage'] as const;

/**
 * What only the Owner can give to somebody. An Admin does not hold these, may not add them to a role, and may not create
 * or take over a login that has them. API keys never carry them.
 */
export const OWNER_GRANTED_PERMISSIONS = ['employee:private', 'payroll:read', 'payroll:manage', 'attendance:private'] as const;

export type SystemPermission = (typeof SYSTEM_PERMISSIONS)[number];

const KNOWN = new Set<string>(SYSTEM_PERMISSIONS);

export function isSystemPermission(value: string): value is SystemPermission {
  return KNOWN.has(value);
}

/**
 * GST and TDS pages asked for accounting permissions until Compliance got its own (module partition, December
 * 2026): `compliance:read` was `accounting:read`, `compliance:report` was `accounting:report` and
 * `compliance:write` was `accounting:tax`. A migration gave every holder the new name, but a role or API key
 * saved by something that does not know the new names (an installed desktop app, a browser tab left open, a
 * restored backup) lists the accounting one only. So holding the accounting permission still counts as holding
 * its twin. Remove this once every client in use saves the compliance names; until then a role cannot have
 * the books without GST and TDS, which is how it was before.
 */
export const COMPLIANCE_TWIN_OF: Readonly<Record<string, SystemPermission>> = {
  'accounting:read': 'compliance:read',
  'accounting:report': 'compliance:report',
  'accounting:tax': 'compliance:write',
};

/** `permissions`, then the compliance twin of each accounting permission in it that is not already there. */
export function withComplianceTwins(permissions: readonly string[]): string[] {
  const out = [...permissions];
  for (const permission of permissions) {
    const twin = COMPLIANCE_TWIN_OF[permission];
    if (twin && !out.includes(twin)) out.push(twin);
  }
  return out;
}

/** True when `held` (a user's effective permissions) includes `permission`, honouring the `*` wildcard. */
export function holdsPermission(held: ReadonlySet<string> | readonly string[], permission: string): boolean {
  const set = held instanceof Set ? held : new Set(held);
  return set.has('*') || set.has(permission);
}
