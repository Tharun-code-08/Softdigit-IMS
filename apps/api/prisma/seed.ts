/* eslint-disable no-console */
import { PrismaClient, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as bcrypt from 'bcrypt';

/**
 * Idempotent seed used for local development AND fresh production bootstraps.
 * Creates system roles, a default shop, and an owner user.
 */
/**
 * Accounting permissions: read the books, post vouchers, approve them, close
 * periods, bank, tax, and the financial reports. Granted to OWNER, ADMIN and
 * ACCOUNTANT only, so roles defined as "everything except ..." must leave
 * them out explicitly.
 */
const ACCOUNTING_PERMISSIONS = [
  'accounting:read',
  'accounting:post',
  'accounting:approve',
  'accounting:close',
  'accounting:bank',
  'accounting:tax',
  'accounting:report',
];

/**
 * Compliance (GST and TDS) apart from the books: see the pages, run registers and returns,
 * change the set-up and file. Granted with the accounting permissions (OWNER, ADMIN, ACCOUNTANT).
 */
const COMPLIANCE_PERMISSIONS = ['compliance:read', 'compliance:report', 'compliance:write'];

/** Admin, split into narrow permissions (apps plan S8b): OWNER and ADMIN only. */
const ADMIN_AREA_PERMISSIONS = ['settings:read', 'settings:write', 'roles:manage', 'security:manage'];

/**
 * Billing documents without shop:write (apps plan S9, D4), and e-way bills (a
 * transport task) on their own. Accountants get both; dispatch roles get e-way bills.
 */
const BILLING_WRITE = 'billing:write';
const EWAY_BILL_WRITE = 'eway_bill:write';

/** CRM (#1091). The Sales role works its own leads; the rest is for Owner and Admin until a company gives it to others. */
const CRM_SALES_PERMISSIONS = ['crm_lead:read', 'crm_lead:write', 'crm_lead:convert', 'crm_lead:quote'];
const CRM_PERMISSIONS = [
  'crm_lead:read',
  'crm_lead:write',
  'crm_lead:convert',
  'crm_lead:quote',
  'crm_lead:manage',
  'crm_lead:company',
  'crm_lead:import',
  'crm_lead:export',
  'crm_config:write',
];

const ALL_PERMISSIONS = [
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
  // HR (employees): see the staff master (read); OWNER and ADMIN maintain it. Inventory
  // managers keep the read but not the write (they run the sites, not the people).
  'employee:read',
  'employee:write',
  // Bank and ID numbers, salaries, running payroll, photos and map points of check-ins: only the Owner can give these to somebody.
  'employee:private',
  'payroll:read',
  'payroll:manage',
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
  // Stock work for a role that must not see sales (Supervisor): see withNarrowStock.
  'store:read',
  'stock:read',
  'stock_count:write',
  'material_request:read',
  'material_request:write',
  // Selling at the till, without past bills and reports: see withNarrowStock.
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
  ...ACCOUNTING_PERMISSIONS,
  ...COMPLIANCE_PERMISSIONS,
  ...ADMIN_AREA_PERMISSIONS,
  // Written out (not BILLING_WRITE / EWAY_BILL_WRITE) so permission-catalog.spec reads them.
  'billing:write',
  'eway_bill:write',
  // B2.1c: change a rate the price lists and rules suggested (checked only with the pricing module on).
  'pricing:override',
  // A customer return without a bill: Owner, Admin and Inventory manager.
  'returns:no_bill',
  ...CRM_PERMISSIONS,
];

const OWNER_PERMISSIONS = [...ALL_PERMISSIONS];

const OWNER_GRANTED_PERMISSIONS = ['employee:private', 'payroll:read', 'payroll:manage', 'attendance:private'];

const ADMIN_PERMISSIONS = ALL_PERMISSIONS.filter((p) => p !== 'billing:manage' && !OWNER_GRANTED_PERMISSIONS.includes(p));

const INVENTORY_MANAGER_PERMISSIONS = ALL_PERMISSIONS.filter(
  (p) =>
    !ACCOUNTING_PERMISSIONS.includes(p) &&
    !COMPLIANCE_PERMISSIONS.includes(p) &&
    !ADMIN_AREA_PERMISSIONS.includes(p) &&
    !OWNER_GRANTED_PERMISSIONS.includes(p) &&
    !CRM_PERMISSIONS.includes(p) &&
    p !== BILLING_WRITE &&
    p !== 'user:manage' &&
    p !== 'billing:manage' &&
    p !== 'purchase_order:approve' &&
    p !== 'audit_log:read' &&
    p !== 'api:manage' &&
    // Inventory managers run imports; reversing one and onboarding stay with admins.
    p !== 'onboarding:manage' &&
    p !== 'data_import:rollback' &&
    // HR: they may find a person in the staff master, but not edit it.
    p !== 'employee:write',
);

const WAREHOUSE_STAFF_PERMISSIONS = [
  'shop:read',
  'company:read',
  'contract:read',
  'product:read',
  'storage_location:read',
  'supplier:read',
  'rfq:read',
  'quote:read',
  'purchase_order:read',
  'goods_receipt:read',
  'goods_receipt:create',
  'goods_issue:read',
  'goods_issue:create',
  'stock_transfer:read',
  'stock_transfer:create',
  'damage:read',
  'damage:create',
  // Counting stock and asking for goods, without shop:write. Mirrors the migration 20270826002700_warehouse_staff_counts.
  'stock_count:write',
  'material_request:write',
  'report:view',
  EWAY_BILL_WRITE,
];

const VIEWER_PERMISSIONS = [
  'shop:read',
  'company:read',
  'contract:read',
  'product:read',
  'storage_location:read',
  'supplier:read',
  'rfq:read',
  'quote:read',
  'purchase_order:read',
  'goods_receipt:read',
  'goods_issue:read',
  'stock_transfer:read',
  'damage:read',
  'report:view',
];

const VENDOR_PERMISSIONS = ['vendor_portal:access'];

const PURCHASE_MANAGER_PERMISSIONS = [
  'shop:read',
  'company:read',
  'product:read',
  'supplier:read',
  'supplier:write',
  'rfq:read',
  'rfq:write',
  'contract:read',
  'contract:write',
  'purchase_order:read',
  'purchase_order:create',
  'purchase_order:approve',
  'goods_receipt:read',
  'report:view',
  'report:export',
];

const SALES_PERMISSIONS = [
  'shop:read',
  'company:read',
  'product:read',
  'quote:read',
  'quote:write',
  'goods_issue:read',
  'goods_issue:create',
  'report:view',
  EWAY_BILL_WRITE,
  ...CRM_SALES_PERMISSIONS,
];

/** Staff logins use only the HR app: closed by StaffAccessGuard, so no permission at all. */
const STAFF_PERMISSIONS: string[] = [];

const EMPLOYEE_PERMISSIONS = ['shop:read', 'company:read', 'product:read'];

/** Company-wide finance role: the books plus read access to the documents they come from. */
const ACCOUNTANT_PERMISSIONS = [
  ...ACCOUNTING_PERMISSIONS,
  ...COMPLIANCE_PERMISSIONS,
  BILLING_WRITE,
  EWAY_BILL_WRITE,
  'pricing:override',
  // Staff and what they are paid, for the books. No changes, and no bank or ID numbers.
  'employee:read',
  'payroll:read',
  'shop:read',
  'company:read',
  'contract:read',
  'product:read',
  'storage_location:read',
  'supplier:read',
  'purchase_order:read',
  'goods_receipt:read',
  'goods_issue:read',
  'stock_transfer:read',
  'damage:read',
  'report:view',
  'report:export',
  'audit_log:read',
];

/**
 * Guest houses only: stock and buying, and billing guests at the till. So no shop:read, shop:write
 * or report:view (each opens bills or sales totals), no customers, no approval of orders. Mirrors the migrations
 * 20270825000100_supervisor_role and 20270826000000_till_permission.
 */
const SUPERVISOR_PERMISSIONS = [
  'company:read',
  'store:read',
  'stock:read',
  'stock_count:write',
  'material_request:read',
  'material_request:write',
  'pos:sell',
  'product:read',
  'storage_location:read',
  'supplier:read',
  'purchase_order:read',
  'purchase_order:create',
  'goods_receipt:read',
  'goods_receipt:create',
  'goods_issue:read',
  'goods_issue:create',
  'stock_transfer:read',
  'stock_transfer:create',
  'damage:read',
  'damage:create',
];

/** Whoever holds the wider permissions also holds the narrow stock ones, so they show as on in the role editor. */
const NARROW_STOCK: Array<[narrow: string, wider: string[]]> = [
  ['store:read', ['shop:read']],
  ['stock:read', ['shop:read', 'report:view']],
  ['stock_count:write', ['shop:write']],
  ['material_request:read', ['shop:read']],
  ['material_request:write', ['shop:write']],
  ['pos:sell', ['shop:write']],
];
const withNarrowStock = (permissions: string[]): string[] => [
  ...new Set([...permissions, ...NARROW_STOCK.filter(([, wider]) => wider.every((p) => permissions.includes(p))).map(([narrow]) => narrow)]),
];

const ROLE_DEFINITIONS: Array<{ name: RoleName; permissions: string[] }> = [
  { name: RoleName.OWNER, permissions: OWNER_PERMISSIONS },
  { name: RoleName.ADMIN, permissions: ADMIN_PERMISSIONS },
  { name: RoleName.INVENTORY_MANAGER, permissions: INVENTORY_MANAGER_PERMISSIONS },
  { name: RoleName.PURCHASE_MANAGER, permissions: PURCHASE_MANAGER_PERMISSIONS },
  { name: RoleName.SALES, permissions: SALES_PERMISSIONS },
  { name: RoleName.EMPLOYEE, permissions: EMPLOYEE_PERMISSIONS },
  { name: RoleName.WAREHOUSE_STAFF, permissions: WAREHOUSE_STAFF_PERMISSIONS },
  { name: RoleName.VIEWER, permissions: VIEWER_PERMISSIONS },
  { name: RoleName.VENDOR, permissions: VENDOR_PERMISSIONS },
  { name: RoleName.ACCOUNTANT, permissions: ACCOUNTANT_PERMISSIONS },
  { name: RoleName.STAFF, permissions: STAFF_PERMISSIONS },
  { name: RoleName.SUPERVISOR, permissions: SUPERVISOR_PERMISSIONS },
].map((role) => ({ ...role, permissions: withNarrowStock(role.permissions) }));

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  // The seed bootstraps every tenant table, so it opts out of tenant RLS for its
  // whole session; without this a non-superuser owner hits fail-closed policies.
  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    options: '-c app.allow_unscoped_access=true',
  });
  const prisma = new PrismaClient({ adapter });
  try {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PROD_SEED !== 'true') {
      console.warn('[seed] Skipping production seed: set ALLOW_PROD_SEED=true to override.');
      return;
    }

    for (const role of ROLE_DEFINITIONS) {
      await prisma.role.upsert({
        where: { name: role.name },
        update: { permissions: role.permissions },
        create: { name: role.name, permissions: role.permissions },
      });
    }
    console.log('[seed] Roles upserted');

    const e2eSubscription =
      process.env.NODE_ENV === 'test' || process.env.CI === 'true'
        ? {
            subscriptionPlan: SubscriptionPlan.PLUS,
            subscriptionStatus: SubscriptionStatus.ACTIVE,
            trialEndsAt: new Date('2099-12-31T23:59:59.999Z'),
            subscriptionEndsAt: new Date('2099-12-31T23:59:59.999Z'),
          }
        : {};

    const defaultCompany = await prisma.company.upsert({
      where: { companyCode: 'HQ-CO' },
      update: { isActive: true, ...e2eSubscription },
      create: {
        companyCode: 'HQ-CO',
        companyName: 'SoftdigitIMS HQ',
        address: '1 Main Street',
        isActive: true,
        ...e2eSubscription,
      },
    });
    console.log(`[seed] Default company: ${defaultCompany.companyCode}`);

    const defaultShop = await prisma.shop.upsert({
      where: { shopNumber: 'HQ-001' },
      update: { companyId: defaultCompany.id },
      create: {
        shopNumber: 'HQ-001',
        shopName: 'Headquarters',
        address: '1 Main Street',
        contactPerson: 'System Admin',
        mobile: '+0000000000',
        email: 'hq@retailims.local',
        companyId: defaultCompany.id,
      },
    });
    console.log(`[seed] Default shop: ${defaultShop.shopNumber}`);

    await prisma.storageLocation.upsert({
      where: { shopId_code: { shopId: defaultShop.id, code: 'MAIN' } },
      update: { isActive: true, name: 'Main storage' },
      create: {
        shopId: defaultShop.id,
        code: 'MAIN',
        name: 'Main storage',
        description: 'Default receiving location for workflow tests',
        isActive: true,
      },
    });
    console.log('[seed] Default storage location: MAIN');

    const ownerRole = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });

    const adminEmail = (process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com').toLowerCase();
    // The repository is public, so production never falls back to the dev
    // password and never resets an existing owner's password.
    const isProduction = process.env.NODE_ENV === 'production';
    const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? (isProduction ? undefined : 'Admin@123');
    if (!adminPassword) {
      throw new Error('[seed] SEED_ADMIN_PASSWORD is required when seeding production');
    }
    const passwordHash = await bcrypt.hash(adminPassword, 12);

    await prisma.user.upsert({
      where: { email: adminEmail },
      update: isProduction
        ? { roleId: ownerRole.id, isActive: true }
        : {
            name: 'Owner',
            passwordHash,
            roleId: ownerRole.id,
            shopId: defaultShop.id,
            isActive: true,
            failedLoginCount: 0,
            lockedUntil: null,
            refreshTokenHash: null,
          },
      create: {
        name: 'Owner',
        email: adminEmail,
        passwordHash,
        roleId: ownerRole.id,
        shopId: defaultShop.id,
        isActive: true,
      },
    });
    console.log(`[seed] Owner user ready: ${adminEmail}`);
    console.log('[seed] Done');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[seed] Failed:', err);
  process.exit(1);
});
