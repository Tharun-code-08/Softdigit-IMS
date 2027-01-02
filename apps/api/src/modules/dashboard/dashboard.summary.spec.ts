import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { InvoiceStatus, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { DashboardService, dashboardPeriod } from './dashboard.service';

type SqlArg = { strings?: readonly string[]; values?: unknown[] } | readonly string[];

const sqlText = (arg: SqlArg): string =>
  arg && typeof arg === 'object' && 'strings' in arg && arg.strings ? arg.strings.join('?') : String(arg);
const sqlValues = (arg: SqlArg): unknown[] =>
  arg && typeof arg === 'object' && 'values' in arg && Array.isArray(arg.values) ? arg.values : [];

function setup(rawBySql: (text: string) => unknown = () => []) {
  const queryRaw = jest.fn((arg: SqlArg) => Promise.resolve(rawBySql(sqlText(arg))));
  const prisma = {
    product: { count: jest.fn().mockResolvedValue(12), groupBy: jest.fn().mockResolvedValue([]) },
    goodsReceiptHeader: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    goodsIssueHeader: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    salesOrderHeader: { count: jest.fn().mockResolvedValue(0) },
    storageLocation: { count: jest.fn().mockResolvedValue(0) },
    rfqHeader: { count: jest.fn().mockResolvedValue(0) },
    supplierQuotationHeader: { count: jest.fn().mockResolvedValue(0) },
    purchaseOrderHeader: { count: jest.fn().mockResolvedValue(99) },
    stockLedger: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'sl-1',
          transactionType: 'GOODS_ISSUE',
          transactionRef: 'GI-7',
          transactionDate: new Date('2026-11-19T00:00:00Z'),
          inQty: '0',
          outQty: '4.5',
          product: { productCode: 'SKU-1', description: 'Widget' },
          shop: { shopName: 'Main store' },
        },
      ]),
    },
    invoiceHeader: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'inv-1',
          invoiceNumber: 'INV-1',
          invoiceDate: new Date('2026-11-20T00:00:00Z'),
          totalValue: '1180.00',
          currency: 'INR',
          status: 'ISSUED',
          customer: { customerName: 'Ravi Stores' },
        },
      ]),
    },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ accountingCurrency: 'inr' }) },
    shop: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: queryRaw,
  };
  const service = new DashboardService(prisma as never);
  return { service, prisma, queryRaw };
}

const admin = {
  id: 'u-1',
  role: RoleName.ADMIN,
  shopId: 'shop-1',
  companyId: 'co-1',
  tenantShopIds: ['shop-1', 'shop-2'],
  permissions: ['report:view'],
} as unknown as RequestUser;

const storeUser = { ...admin, role: RoleName.SHOP_USER, shopId: 'shop-1' } as RequestUser;

describe('cash on the executive dashboard', () => {
  it('counts neither a receipt nor a supplier payment that was reversed', async () => {
    const sum = (amount: number) => ({ aggregate: jest.fn().mockResolvedValue({ _sum: { amount, totalValue: 0 } }) });
    const prisma = { invoiceHeader: sum(0), paymentReceipt: sum(900), supplierPayment: sum(300), paymentEntry: { groupBy: jest.fn().mockResolvedValue([]) }, $queryRaw: jest.fn().mockResolvedValue([]) };
    const card = await (new DashboardService(prisma as never) as any).fetchFinancialCard(['shop-1']);
    expect(card.cashAvailable).toBe(600);
    for (const { aggregate } of [prisma.paymentReceipt, prisma.supplierPayment]) {
      expect(aggregate).toHaveBeenCalledWith({ _sum: { amount: true }, where: { shopId: { in: ['shop-1'] }, reversedAt: null, paymentEntryId: null } });
    }
  });
});

describe('dashboard summary KPIs', () => {
  it('reports out-of-stock, period sales/purchases and pending purchase orders from source documents', async () => {
    const { service, queryRaw } = setup((text) => {
      if (text.includes('out_count')) {
        return [{ total_value: '2500.5', low_count: '3', critical_count: '2', warning_count: '1', out_count: '2' }];
      }
      if (text.includes('purchases AS')) {
        return [{ sales_total: '1180.00', sales_count: 1, sales_returns: '118.00', purchases_total: '5000.255', purchases_count: 2 }];
      }
      if (text.includes('AS pending')) return [{ pending: 4 }];
      return [];
    });

    const summary = await service.summary(admin, 'shop-1', { date_from: '2026-11-20', date_to: '2026-11-20' });

    expect(summary.outOfStockCount).toBe(2);
    expect(summary.totalStockValue).toBe(2500.5);
    expect(summary.baseCurrency).toBe('INR');
    expect(summary.period).toEqual({
      from: '2026-11-20',
      to: '2026-11-20',
      salesTotal: 1180,
      salesCount: 1,
      salesReturns: 118,
      purchasesTotal: 5000.26,
      purchasesCount: 2,
    });
    expect(summary.kpiContext.pendingPurchaseOrders).toBe(4);

    const periodCall = queryRaw.mock.calls.find(([arg]) => sqlText(arg).includes('purchases AS'));
    const periodSql = sqlText(periodCall![0]);
    // Billed invoices only, at the document's rate, never opening balances.
    expect(periodSql).toContain("i.status NOT IN ('DRAFT', 'VOID') AND NOT i.is_opening");
    expect(periodSql).toContain('i.total_value * COALESCE(i.fx_rate_used, 1)');
    expect(periodSql).toContain("c.status IN ('ISSUED', 'APPLIED')");
    expect(periodSql).toContain("po.status = 'CONFIRMED'");
    expect(sqlValues(periodCall![0])).toEqual(expect.arrayContaining([['shop-1'], '2026-11-20']));
  });

  it('counts a confirmed purchase order as pending only while a line is not fully received', async () => {
    const { service, queryRaw, prisma } = setup(() => []);
    await service.summary(admin, 'shop-1');
    const pendingCall = queryRaw.mock.calls.find(([arg]) => sqlText(arg).includes('AS pending'));
    const pendingSql = sqlText(pendingCall![0]);
    expect(pendingSql).toContain("poh.status = 'CONFIRMED'");
    expect(pendingSql).toContain("grh.status = 'POSTED'");
    expect(pendingSql).toContain('WHERE still_to_come > 0');
    // Only the shops of this person, and the goods of a finished supplier return are to come again.
    expect(sqlValues(pendingCall![0])).toEqual(expect.arrayContaining([['shop-1'], 'DONE']));
    // The old status-only count is no longer used for the KPI.
    expect(prisma.purchaseOrderHeader.count).not.toHaveBeenCalled();
  });

  it('lists recent stock movements and billed recent sales for the scoped stores', async () => {
    const { service, prisma } = setup(() => []);
    const summary = await service.summary(admin, 'shop-1');

    expect(summary.recentStockMovements).toEqual([
      {
        id: 'sl-1',
        date: '2026-11-19T00:00:00.000Z',
        type: 'GOODS_ISSUE',
        reference: 'GI-7',
        productCode: 'SKU-1',
        description: 'Widget',
        shopName: 'Main store',
        inQty: 0,
        outQty: 4.5,
      },
    ]);
    expect(summary.recentSales).toEqual([
      expect.objectContaining({ invoiceNumber: 'INV-1', customer: 'Ravi Stores', totalValue: 1180, currency: 'INR' }),
    ]);
    expect(prisma.stockLedger.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { shopId: 'shop-1' } }));
    expect(prisma.invoiceHeader.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { shopId: 'shop-1', status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.VOID] }, isOpening: false },
      }),
    );
  });

  it('aggregates all tenant stores for an admin with no store filter', async () => {
    const { service, prisma } = setup(() => []);
    await service.summary(admin);
    expect(prisma.stockLedger.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { shopId: { in: ['shop-1', 'shop-2'] } } }),
    );
  });
});

describe('dashboard store scope', () => {
  it('keeps a store user on their own store even when tenant stores list the whole company', async () => {
    const { service, prisma } = setup(() => []);
    await service.summary(storeUser);
    expect(prisma.stockLedger.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { shopId: 'shop-1' } }));
    expect(prisma.invoiceHeader.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ shopId: 'shop-1' }) }),
    );
  });

  it('rejects another store for a store user before querying', async () => {
    const { service, queryRaw, prisma } = setup(() => []);
    await expect(service.summary(storeUser, 'shop-2')).rejects.toBeInstanceOf(ForbiddenException);
    expect(queryRaw).not.toHaveBeenCalled();
    expect(prisma.invoiceHeader.findMany).not.toHaveBeenCalled();
  });

  it('rejects a store outside the organisation for an admin', async () => {
    const { service, queryRaw } = setup(() => []);
    await expect(service.summary(admin, 'foreign-shop')).rejects.toBeInstanceOf(ForbiddenException);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('rejects a store user with no assigned store', async () => {
    const { service } = setup(() => []);
    await expect(service.summary({ ...storeUser, shopId: null })).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('dashboard period', () => {
  it('defaults to today and accepts a single day', () => {
    expect(dashboardPeriod(undefined, undefined, new Date('2026-11-20T10:00:00Z'))).toEqual({ from: '2026-11-20', to: '2026-11-20' });
    expect(dashboardPeriod('2026-11-01')).toEqual({ from: '2026-11-01', to: '2026-11-01' });
    expect(dashboardPeriod('2026-11-01', '2026-11-20')).toEqual({ from: '2026-11-01', to: '2026-11-20' });
  });

  it.each([
    ['2026-02-30', undefined],
    ['20/11/2026', undefined],
    ['2026-11-20', '2026-11-01'],
    ['2025-01-01', '2026-11-20'],
  ])('rejects %s..%s before any query runs', async (from, to) => {
    const { service, queryRaw } = setup(() => []);
    await expect(service.summary(admin, 'shop-1', { date_from: from, date_to: to })).rejects.toBeInstanceOf(BadRequestException);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
