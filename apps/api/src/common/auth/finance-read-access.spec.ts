import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma, RoleName } from '@prisma/client';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { PERMISSIONS_KEY } from '../decorators/require-permission.decorator';
import { PermissionsGuard } from '../guards/permissions.guard';
import { DocumentPdfService } from '../pdf/document-pdf.service';
import type { RequestUser } from '../types/request-user';
import * as shopAccess from '../utils/shop-access';
import { holdsInShop, shopIdsHolding } from '../utils/shop-scope';
import { DashboardService } from '../../modules/dashboard/dashboard.service';
import { InvoicesController } from '../../modules/invoices/invoices.controller';
import { InvoicesService } from '../../modules/invoices/invoices.service';
import { PaymentsController } from '../../modules/payments/payments.controller';
import { SupplierBillsService } from '../../modules/supplier-bills/supplier-bills.service';
import { GoodsReceiptsService } from '../../modules/goods-receipts/goods-receipts.service';
import { PurchaseOrdersService } from '../../modules/purchase-orders/purchase-orders.service';
import { ReportsService } from '../../modules/reports/reports.service';
import { StatementsController } from '../../modules/statements/statements.controller';
import { SupplierBillsController } from '../../modules/supplier-bills/supplier-bills.controller';
import { SupplierPaymentsController } from '../../modules/supplier-payments/supplier-payments.controller';

/**
 * ASVS V8.2.1: reading supplier bills, supplier payments and customer payments needs supplier_bill:read,
 * supplier_payment:read and customer_payment:read, not shop:read. EMPLOYEE, SALES and VIEWER hold shop:read and must
 * not see them; every other role that could keeps access. Invoices stay on shop:read (a product decision).
 */

const PRISMA_DIR = join(__dirname, '..', '..', '..', 'prisma');
const seed = readFileSync(join(PRISMA_DIR, 'seed.ts'), 'utf8');

/** A role list from the seed, with spreads and `.filter` derivations of ALL_PERMISSIONS expanded the simple way. */
function seedList(name: string): string[] {
  const block = new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`).exec(seed)?.[1];
  if (block === undefined) throw new Error(`No list ${name} in the seed`);
  const spread = [...block.matchAll(/\.\.\.([A-Z_]+)/g)].flatMap((m) => seedList(m[1]));
  const constants: Record<string, string> = { EWAY_BILL_WRITE: 'eway_bill:write', BILLING_WRITE: 'billing:write' };
  const named = [...block.matchAll(/^\s*([A-Z_]+),?\s*$/gm)].map((m) => constants[m[1]]).filter(Boolean);
  return [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]).concat(spread, named);
}

const READS = ['supplier_bill:read', 'supplier_payment:read'];

describe('supplier bills and payments: who may read them (ASVS V8.2.1)', () => {
  describe('seeded roles', () => {
    it.each(['EMPLOYEE_PERMISSIONS', 'SALES_PERMISSIONS', 'VIEWER_PERMISSIONS'])('%s keeps shop:read but cannot read supplier bills or payments', (list) => {
      const perms = seedList(list);
      expect(perms).toContain('shop:read');
      for (const p of READS) expect(perms).not.toContain(p);
    });

    it.each(['WAREHOUSE_STAFF_PERMISSIONS', 'PURCHASE_MANAGER_PERMISSIONS', 'ACCOUNTANT_PERMISSIONS', 'ALL_PERMISSIONS'])('%s can read both', (list) => {
      expect(seedList(list)).toEqual(expect.arrayContaining(READS));
    });

    it('derives OWNER, ADMIN and INVENTORY_MANAGER from ALL_PERMISSIONS without filtering the new permissions out', () => {
      const inventoryFilter = /const INVENTORY_MANAGER_PERMISSIONS = ALL_PERMISSIONS\.filter\(([\s\S]*?)\);\n/.exec(seed)?.[1] ?? '';
      expect(inventoryFilter).not.toMatch(/supplier_(bill|payment):read/);
      expect(seed).toMatch(/const OWNER_PERMISSIONS = \[\.\.\.ALL_PERMISSIONS\]/);
      expect(seed).toMatch(/const ADMIN_PERMISSIONS = ALL_PERMISSIONS\.filter\(\(p\) => p !== 'billing:manage'\)/);
    });

    it('the migration grants the same roles as the seed (plus SHOP_USER, the legacy name for WAREHOUSE_STAFF)', () => {
      const dir = readdirSync(join(PRISMA_DIR, 'migrations')).find((d) => d.endsWith('_supplier_bill_payment_read'));
      expect(dir).toBeDefined();
      const sql = readFileSync(join(PRISMA_DIR, 'migrations', dir!, 'migration.sql'), 'utf8');
      const roleList = /ro\.name::text IN \(([^)]*)\)/.exec(sql)?.[1] ?? '';
      const granted = [...roleList.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort();
      expect(granted).toEqual(['ACCOUNTANT', 'ADMIN', 'INVENTORY_MANAGER', 'OWNER', 'PURCHASE_MANAGER', 'SHOP_USER', 'WAREHOUSE_STAFF']);
      for (const denied of ['EMPLOYEE', 'SALES', 'VIEWER']) expect(granted).not.toContain(denied);
      // Company role overrides: only the kept roles are extended.
      const overrideRoles = /WHEN e\.role_name IN \(([^)]*)\)/.exec(sql)?.[1] ?? '';
      expect(overrideRoles).not.toMatch(/EMPLOYEE|SALES|VIEWER/);
    });
  });

  describe('routes', () => {
    const required = (cls: { prototype: object }, method: string): string[] =>
      Reflect.getMetadata(PERMISSIONS_KEY, (cls.prototype as Record<string, unknown>)[method] as object) ?? [];

    it('asks for supplier_bill:read to list, open or preview a supplier bill', () => {
      for (const m of ['list', 'get', 'previewFromGoodsReceipt']) expect(required(SupplierBillsController, m)).toEqual(['supplier_bill:read']);
    });

    it('asks for supplier_payment:read to list or open a supplier payment', () => {
      for (const m of ['list', 'get']) expect(required(SupplierPaymentsController, m)).toEqual(['supplier_payment:read']);
    });

    it('asks for both, with report:view, for a supplier statement', () => {
      expect(required(StatementsController, 'supplier')).toEqual(['report:view', ...READS]);
    });

    it('refuses shop:read alone and allows the new permission (PermissionsGuard)', () => {
      const guard = new PermissionsGuard(new Reflector());
      const context = (user: Partial<RequestUser>, method: string): ExecutionContext =>
        ({
          getHandler: () => (SupplierBillsController.prototype as unknown as Record<string, unknown>)[method],
          getClass: () => SupplierBillsController,
          switchToHttp: () => ({ getRequest: () => ({ user, params: {}, body: {}, query: {} }) }),
        }) as unknown as ExecutionContext;
      const sales = { id: 'u', role: RoleName.SALES, permissions: ['shop:read', 'report:view'] };
      const warehouse = { id: 'u', role: RoleName.WAREHOUSE_STAFF, permissions: ['shop:read', 'supplier_bill:read'] };
      expect(() => guard.canActivate(context(sales, 'list'))).toThrow(ForbiddenException);
      expect(() => guard.canActivate(context(sales, 'get'))).toThrow(ForbiddenException);
      expect(guard.canActivate(context(warehouse, 'list'))).toBe(true);
    });
  });

  describe('PDFs and email history', () => {
    const assertCanRead = (user: Partial<RequestUser>, kind: string) =>
      (Object.create(DocumentPdfService.prototype) as { assertCanRead: (u: unknown, k: string) => void }).assertCanRead(user, kind);

    it('needs the new permissions for supplier bill and payment PDFs; invoices still need shop:read', () => {
      const viewer = { role: RoleName.VIEWER, permissions: ['shop:read'] };
      expect(() => assertCanRead(viewer, 'supplier-bill')).toThrow(ForbiddenException);
      expect(() => assertCanRead(viewer, 'supplier-payment')).toThrow(ForbiddenException);
      expect(() => assertCanRead(viewer, 'invoice')).not.toThrow();
      const accountant = { role: RoleName.ACCOUNTANT, permissions: ['shop:read', ...READS] };
      expect(() => assertCanRead(accountant, 'supplier-bill')).not.toThrow();
      expect(() => assertCanRead(accountant, 'supplier-payment')).not.toThrow();
    });
  });

  describe('reports', () => {
    function reports(rows: unknown[] = [{ supplier_id: 'sup1' }]) {
      const prisma = { $queryRaw: jest.fn().mockResolvedValue(rows) };
      const svc = Object.create(ReportsService.prototype) as ReportsService & Record<string, unknown>;
      Object.assign(svc, { prisma, assertReportsAllowed: jest.fn(), resolveShopIds: jest.fn().mockResolvedValue(['s1', 's2']) });
      return { svc, prisma };
    }

    it('refuses supplier outstanding without supplier_bill:read, before any query', async () => {
      const { svc, prisma } = reports();
      const sales = { id: 'u', companyId: 'co', role: RoleName.SALES, permissions: ['shop:read', 'report:view'] } as RequestUser;
      await expect(svc.outstanding(sales, 'supplier')).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      await expect(svc.outstanding(sales, 'customer')).resolves.toBeDefined();
    });

    it('leaves out shops where a role-in-shop takes supplier_bill:read away', async () => {
      const { svc, prisma } = reports();
      const user = { id: 'u', companyId: 'co', role: RoleName.WAREHOUSE_STAFF, permissions: ['report:view', 'supplier_bill:read'], shopPermissions: { s2: ['report:view'] } } as unknown as RequestUser;
      await svc.outstanding(user, 'supplier');
      const sql = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
      expect(sql.values).toContain('s1');
      expect(sql.values).not.toContain('s2');
    });
  });

  describe('dashboard', () => {
    function dashboard() {
      const agg = jest.fn().mockResolvedValue({ _sum: { totalValue: 0, amount: 100 } });
      const prisma = {
        invoiceHeader: { aggregate: agg },
        $queryRaw: jest.fn().mockResolvedValue([{ profit: '0' }]),
        paymentReceipt: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 500 } }) },
        supplierPayment: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 200 } }) },
        paymentEntry: { groupBy: jest.fn().mockResolvedValue([]) },
      };
      const svc = Object.create(DashboardService.prototype) as { prisma: unknown; fetchFinancialCard: (ids: string[], reads: boolean) => Promise<{ cashAvailable: number | null }> };
      svc.prisma = prisma;
      return { svc, prisma };
    }

    it('hides cash available (receipts less supplier payments) without the payment permissions', async () => {
      const without = dashboard();
      expect((await without.svc.fetchFinancialCard(['s1'], false)).cashAvailable).toBeNull();
      expect(without.prisma.supplierPayment.aggregate).not.toHaveBeenCalled();
      const withRead = dashboard();
      expect((await withRead.svc.fetchFinancialCard(['s1'], true)).cashAvailable).toBe(300);
    });
  });

  describe('bills embedded in goods receipt and purchase order details', () => {
    const bills = [{ id: 'b1', billNumber: 'BILL-1', billDate: new Date(), status: 'ISSUED', totalValue: 100, paidValue: 40 }];
    const viewer = { id: 'u', companyId: 'co', shopId: 's1', role: RoleName.VIEWER, permissions: ['shop:read', 'goods_receipt:read', 'purchase_order:read'] } as RequestUser;
    const purchaser = { ...viewer, role: RoleName.PURCHASE_MANAGER, permissions: [...viewer.permissions, 'supplier_bill:read'] } as RequestUser;

    it('leaves the bills out of a goods receipt for goods_receipt:read alone', async () => {
      const prisma = { goodsReceiptHeader: { findUnique: jest.fn().mockResolvedValue({ id: 'gr1', shopId: 's1', items: [], supplierBills: bills }) } };
      const svc = Object.create(GoodsReceiptsService.prototype) as GoodsReceiptsService;
      Object.assign(svc, { prisma });
      expect(await svc.get(viewer, 'gr1')).not.toHaveProperty('supplierBills');
      expect(await svc.get(purchaser, 'gr1')).toHaveProperty('supplierBills', bills);
    });

    it('leaves the bills (and what was paid on them) out of a purchase order for purchase_order:read alone', async () => {
      const prisma = { purchaseOrderHeader: { findUnique: jest.fn().mockResolvedValue({ id: 'po1', shopId: 's1', status: 'APPROVED', items: [], goodsReceipts: [], supplierReturns: [], supplierBills: bills }) } };
      const svc = Object.create(PurchaseOrdersService.prototype) as PurchaseOrdersService & Record<string, unknown>;
      Object.assign(svc, { prisma, withLifecycle: (po: unknown) => po, serialize: (po: unknown) => po });
      jest.spyOn(shopAccess, 'verifyShopInTenant').mockResolvedValue(undefined);
      expect(await svc.get(viewer, 'po1')).not.toHaveProperty('supplierBills');
      expect(await svc.get(purchaser, 'po1')).toHaveProperty('supplierBills', bills);
    });

    it('holdsInShop needs the permission in the company role and in a role-in-shop that narrows it', () => {
      expect(holdsInShop(purchaser, 's1', 'supplier_bill:read')).toBe(true);
      expect(holdsInShop(viewer, 's1', 'supplier_bill:read')).toBe(false);
      expect(holdsInShop({ ...purchaser, shopPermissions: { s1: ['shop:read'] } } as RequestUser, 's1', 'supplier_bill:read')).toBe(false);
    });
  });

  describe('shopIdsHolding', () => {
    it('keeps shops with no role-in-shop and drops those whose role-in-shop lacks the permission', () => {
      const user = { shopPermissions: { a: ['supplier_bill:read'], b: ['shop:read'] } } as unknown as RequestUser;
      expect(shopIdsHolding(user, ['a', 'b', 'c'], 'supplier_bill:read')).toEqual(['a', 'c']);
      expect(shopIdsHolding({} as RequestUser, ['a'], 'supplier_bill:read')).toEqual(['a']);
    });
  });

  describe('customer payments (customer_payment:read; invoices stay on shop:read)', () => {
    const CUSTOMER = 'customer_payment:read';
    const required = (cls: { prototype: object }, method: string): string[] =>
      Reflect.getMetadata(PERMISSIONS_KEY, (cls.prototype as Record<string, unknown>)[method] as object) ?? [];
    const sales = { id: 'u', companyId: 'co', shopId: 's1', role: RoleName.SALES, permissions: ['shop:read', 'report:view'] } as RequestUser;
    const accountant = { ...sales, role: RoleName.ACCOUNTANT, permissions: ['shop:read', 'report:view', CUSTOMER, ...READS] } as RequestUser;

    it.each(['EMPLOYEE_PERMISSIONS', 'SALES_PERMISSIONS', 'VIEWER_PERMISSIONS'])('%s cannot read customer payments', (list) => {
      expect(seedList(list)).not.toContain(CUSTOMER);
    });

    it.each(['WAREHOUSE_STAFF_PERMISSIONS', 'PURCHASE_MANAGER_PERMISSIONS', 'ACCOUNTANT_PERMISSIONS', 'ALL_PERMISSIONS'])('%s can', (list) => {
      expect(seedList(list)).toContain(CUSTOMER);
    });

    it('the migration grants the same roles as the seed', () => {
      const dir = readdirSync(join(PRISMA_DIR, 'migrations')).find((d) => d.endsWith('_customer_payment_read'));
      expect(dir).toBeDefined();
      const sql = readFileSync(join(PRISMA_DIR, 'migrations', dir!, 'migration.sql'), 'utf8');
      const granted = [...(/r\.name::text IN \(([^)]*)\)/.exec(sql)?.[1] ?? '').matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort();
      expect(granted).toEqual(['ACCOUNTANT', 'ADMIN', 'INVENTORY_MANAGER', 'OWNER', 'PURCHASE_MANAGER', 'SHOP_USER', 'WAREHOUSE_STAFF']);
      expect(/WHEN e\.role_name IN \(([^)]*)\)/.exec(sql)?.[1] ?? '').not.toMatch(/EMPLOYEE|SALES|VIEWER/);
    });

    it('asks for customer_payment:read to list or open a payment and for a customer statement; invoices stay shop:read', () => {
      for (const m of ['list', 'get']) expect(required(PaymentsController, m)).toEqual([CUSTOMER]);
      expect(required(PaymentsController, 'modes')).toEqual(['shop:read']);
      expect(required(StatementsController, 'customer')).toEqual(['report:view', CUSTOMER]);
      for (const m of ['list', 'get']) expect(required(InvoicesController, m)).toEqual(['shop:read']);
    });

    it('needs customer_payment:read for payment PDFs, not for invoice PDFs', () => {
      const assertCanRead = (user: Partial<RequestUser>, kind: string) =>
        (Object.create(DocumentPdfService.prototype) as { assertCanRead: (u: unknown, k: string) => void }).assertCanRead(user, kind);
      expect(() => assertCanRead(sales, 'payment')).toThrow(ForbiddenException);
      expect(() => assertCanRead(sales, 'invoice')).not.toThrow();
      expect(() => assertCanRead(accountant, 'payment')).not.toThrow();
    });

    it("shows an invoice to shop:read but leaves its payment records out without customer_payment:read", async () => {
      const payments = [{ id: 'p1', receiptNumber: 'RCPT-1', amount: 50 }];
      const svc = Object.create(InvoicesService.prototype) as InvoicesService;
      Object.assign(svc, {
        prisma: {
          invoiceHeader: { findUnique: jest.fn().mockResolvedValue({ id: 'i1', shopId: 's1', kind: 'INVOICE', paidValue: 50, payments }) },
          einvoiceDocument: { findUnique: jest.fn().mockResolvedValue(null) },
        },
        subscriptions: { assertFeatureForShop: jest.fn() },
      });
      const forSales = await svc.get(sales, 'i1');
      expect(forSales).not.toHaveProperty('payments');
      expect(forSales).toMatchObject({ id: 'i1', paidValue: 50 });
      expect(await svc.get(accountant, 'i1')).toHaveProperty('payments', payments);
    });

    it("leaves a supplier bill's payments out without supplier_payment:read", async () => {
      const payments = [{ id: 'sp1', paymentNumber: 'PAY-1' }];
      const svc = Object.create(SupplierBillsService.prototype) as SupplierBillsService;
      Object.assign(svc, { prisma: { supplierBillHeader: { findUnique: jest.fn().mockResolvedValue({ id: 'b1', shopId: 's1', payments }) } } });
      const billsOnly = { ...sales, role: RoleName.WAREHOUSE_STAFF, permissions: ['shop:read', 'supplier_bill:read'] } as RequestUser;
      expect(await svc.get(billsOnly, 'b1')).not.toHaveProperty('payments');
      expect(await svc.get(accountant, 'b1')).toHaveProperty('payments', payments);
    });

    it('needs both payment permissions for cash available on the dashboard', async () => {
      const svc = Object.create(DashboardService.prototype) as DashboardService & Record<string, jest.Mock>;
      const fetchFinancialCard = jest.fn().mockResolvedValue({});
      Object.assign(svc, { resolveDashboardShopIds: jest.fn().mockResolvedValue(['s1']), fetchFinancialCard, fetchInventoryCard: jest.fn(), fetchAttentionCard: jest.fn() });
      await svc.executive({ ...accountant, permissions: ['report:view', ...READS] } as RequestUser);
      await svc.executive(accountant);
      expect(fetchFinancialCard.mock.calls.map((c) => c[1])).toEqual([false, true]);
    });
  });
});
