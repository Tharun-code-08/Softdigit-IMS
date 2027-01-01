import { Prisma, RoleName } from '@prisma/client';
import { EXPORT_ROW_LIMIT, ReportsService, lowStockBand, monthlyTotals } from './reports.service';

const owner = { id: 'u', companyId: 'co', role: RoleName.OWNER, shopId: null, tenantShopIds: ['s1'] } as any;
const subscriptions = { assertFeature: jest.fn() } as any;
const RANGE = { date_from: '2026-10-01', date_to: '2026-11-30' };

describe('monthlyTotals', () => {
  it('folds days into calendar months, oldest first, rounding to paise', () => {
    expect(
      monthlyTotals([
        { date: new Date('2026-11-30T00:00:00Z'), count: 2, value: new Prisma.Decimal('10.105') },
        { date: new Date('2026-10-01T00:00:00Z'), count: 1, value: 5 },
        { date: new Date('2026-11-01T00:00:00Z'), count: 3, value: null },
      ]),
    ).toEqual([
      { month: '2026-10', count: 1, totalValue: 5 },
      { month: '2026-11', count: 5, totalValue: 10.11 },
    ]);
  });
});

describe('lowStockBand', () => {
  it('matches the bands the Low stock page shows', () => {
    expect(lowStockBand(0, 10)).toBe('Out of stock');
    expect(lowStockBand(2, 10)).toBe('Critical');
    expect(lowStockBand(4, 10)).toBe('Very low');
    expect(lowStockBand(8, 10)).toBe('Low');
  });
});

describe('PO and sales summaries', () => {
  function serviceWith(model: string, rows: unknown[]) {
    const delegate = {
      findMany: jest.fn().mockResolvedValue(rows),
      aggregate: jest.fn().mockResolvedValue({ _count: { _all: 120 }, _sum: { totalValue: new Prisma.Decimal('9876.5') } }),
      groupBy: jest.fn().mockImplementation(({ by }: { by: string[] }) =>
        Promise.resolve(
          by[0] === 'status'
            ? [{ status: 'CONFIRMED', _count: { _all: 100 } }]
            : [
                { [by[0]]: new Date('2026-10-05T00:00:00Z'), _count: { _all: 70 }, _sum: { totalValue: 5000 } },
                { [by[0]]: new Date('2026-11-05T00:00:00Z'), _count: { _all: 50 }, _sum: { totalValue: 4876.5 } },
              ],
        ),
      ),
    };
    const prisma = { [model]: delegate, shop: { findMany: jest.fn().mockResolvedValue([{ id: 's1' }]) } } as any;
    return { service: new ReportsService(prisma, subscriptions, {} as any), delegate };
  }

  it('returns monthly totals of the whole filtered range, not just the page', async () => {
    const { service } = serviceWith('purchaseOrderHeader', [{ id: 'p', poNumber: 'PO-1', poDate: new Date('2026-11-05'), supplier: 'A', status: 'CONFIRMED', totalValue: 1 }]);
    const result = await service.purchaseOrderSummary(owner, { ...RANGE, page: 1, limit: 50 });
    expect(result.monthly).toEqual([
      { month: '2026-10', count: 70, totalValue: 5000 },
      { month: '2026-11', count: 50, totalValue: 4876.5 },
    ]);
    expect(result.kpis.totalValue).toBe(9876.5);
    expect(result.pagination).toEqual({ page: 1, limit: 50, totalCount: 120 });
  });

  it('exports every matching purchase order with readable columns, flagging the row cap', async () => {
    const many = Array.from({ length: EXPORT_ROW_LIMIT + 1 }, (_, i) => ({ poNumber: `PO-${i}`, poDate: new Date('2026-11-05T00:00:00Z'), supplier: 'Acme', status: 'DRAFT', totalValue: new Prisma.Decimal(1) }));
    const { service, delegate } = serviceWith('purchaseOrderHeader', many);
    const result = await service.purchaseOrderExport(owner, { ...RANGE, supplier: 'acme' });
    expect(delegate.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: EXPORT_ROW_LIMIT + 1, where: expect.objectContaining({ supplier: { contains: 'acme', mode: 'insensitive' } }) }));
    expect(result.truncated).toBe(true);
    expect(result.rows).toHaveLength(EXPORT_ROW_LIMIT);
    expect(result.rows[0]).toEqual({ 'PO Number': 'PO-0', Date: '2026-11-05', Supplier: 'Acme', Status: 'DRAFT', 'Total Value': 1 });
  });

  it('exports sales orders with the customer name', async () => {
    const { service } = serviceWith('salesOrderHeader', [{ soNumber: 'SO-1', orderDate: new Date('2026-11-05T00:00:00Z'), status: 'CONFIRMED', totalValue: 5, customer: { customerName: 'Ravi' } }]);
    const result = await service.salesOrderExport(owner, RANGE);
    expect(result).toEqual({ truncated: false, rows: [{ 'Order Number': 'SO-1', Date: '2026-11-05', Customer: 'Ravi', Status: 'CONFIRMED', 'Total Value': 5 }] });
  });
});

describe('register paging', () => {
  it('keeps the plain list for callers that send no page', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'g' }]);
    const prisma = { goodsReceiptHeader: { findMany } } as any;
    const service = new ReportsService(prisma, subscriptions, {} as any);
    await expect(service.grRegister(owner, RANGE)).resolves.toEqual([{ id: 'g' }]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 5000 }));
  });

  it('pages goods receipts and totals every page by their lines', async () => {
    const prisma = {
      goodsReceiptHeader: { findMany: jest.fn().mockResolvedValue([{ id: 'g' }]), count: jest.fn().mockResolvedValue(61) },
      goodsReceiptItem: { aggregate: jest.fn().mockResolvedValue({ _count: { _all: 9 }, _sum: { lineValue: new Prisma.Decimal('450.5') } }) },
    } as any;
    const service = new ReportsService(prisma, subscriptions, {} as any);
    const result = await service.grRegister(owner, RANGE, { page: 2, limit: 30, q: ' acme ' });
    expect(result).toEqual({ rows: [{ id: 'g' }], summary: { totalValue: 450.5, itemCount: 9 }, pagination: { page: 2, limit: 30, totalCount: 61 } });
    const args = prisma.goodsReceiptHeader.findMany.mock.calls[0][0];
    expect(args).toMatchObject({ skip: 30, take: 30 });
    expect(args.where.OR).toContainEqual({ supplierName: { contains: 'acme', mode: 'insensitive' } });
  });

  it('pages goods issues with monthly counts and the reasons of the period', async () => {
    const groupBy = jest.fn().mockImplementation(({ by }: { by: string[] }) =>
      Promise.resolve(by[0] === 'giDate' ? [{ giDate: new Date('2026-11-02T00:00:00Z'), _count: { _all: 4 } }] : [{ issueReason: 'DAMAGE' }, { issueReason: 'SAMPLE' }]),
    );
    const prisma = { goodsIssueHeader: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(4), groupBy } } as any;
    const service = new ReportsService(prisma, subscriptions, {} as any);
    const result: any = await service.giRegister(owner, RANGE.date_from, RANGE.date_to, undefined, { page: 1, reason: 'DAMAGE' });
    expect(result.summary).toEqual({ monthly: [{ month: '2026-11', count: 4 }], reasons: ['DAMAGE', 'SAMPLE'] });
    expect(prisma.goodsIssueHeader.findMany.mock.calls[0][0].where).toMatchObject({ issueReason: 'DAMAGE' });
    // The reason list is not narrowed by the reason picked.
    expect(groupBy.mock.calls.find(([a]: any) => a.by[0] === 'issueReason')[0].where).not.toHaveProperty('issueReason');
  });

  it('pages the stock ledger newest first', async () => {
    const row = { id: 'l', transactionDate: new Date('2026-11-02'), transactionType: 'GR', product: { productCode: 'A', description: 'Apple' }, shopId: 's1', shop: { shopName: 'Town shop' }, inQty: 1, outQty: 0, balanceQty: 1, transactionRef: 'GR-1' };
    const prisma = { stockLedger: { findMany: jest.fn().mockResolvedValue([row]), count: jest.fn().mockResolvedValue(1) } } as any;
    const service = new ReportsService(prisma, subscriptions, {} as any);
    const result: any = await service.stockLedger(owner, undefined, RANGE.date_from, RANGE.date_to, undefined, { page: 1 });
    expect(result.pagination).toEqual({ page: 1, limit: 50, totalCount: 1 });
    expect(result.rows[0]).toMatchObject({ product_code: 'A', reference_number: 'GR-1', shop_id: 's1', shop_name: 'Town shop' });
    expect(prisma.stockLedger.findMany.mock.calls[0][0].orderBy[0]).toEqual({ transactionDate: 'desc' });
  });

  it("keeps a product's movements to the working shop, unless every shop is asked for", async () => {
    const prisma = {
      stockLedger: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', plants: [{ shopId: 's1' }, { shopId: 's2' }] }) },
    } as any;
    const service = new ReportsService(prisma, subscriptions, {} as any);
    const atHome = { ...owner, shopId: 's1', tenantShopIds: ['s1', 's2'] };
    const asked = async (shopId?: string, all?: boolean) => {
      prisma.stockLedger.findMany.mockClear();
      await service.stockLedger(atHome, 'p1', RANGE.date_from, RANGE.date_to, shopId, undefined, all);
      return prisma.stockLedger.findMany.mock.calls[0][0].where;
    };
    expect(await asked()).toMatchObject({ productId: 'p1', shopId: 's1' });
    const everywhere = await asked(undefined, true);
    expect(everywhere).not.toHaveProperty('shopId');
    // Still only shops this person may see.
    expect(everywhere.shop).toBeDefined();
    // A shop that is named wins.
    expect(await asked('s2', true)).toMatchObject({ shopId: 's2' });
  });

  it('sends one page of low stock with bands counted over all of it', async () => {
    const service = new ReportsService({} as any, subscriptions, {} as any);
    const rows = Array.from({ length: 3 }, (_, i) => ({ product_id: `p${i}`, product_code: `P${i}`, description: '', category: 'G', shop_id: 's1', current_stock: new Prisma.Decimal(i), min_stock_level: new Prisma.Decimal(10) }));
    jest.spyOn(service, 'inventory').mockResolvedValue(rows as any);
    const result: any = await service.lowStock(owner, undefined, undefined, { page: 2, limit: 2 });
    expect(result.rows).toHaveLength(1);
    expect(result.summary.bands).toEqual({ 'Out of stock': 1, Critical: 2 });
    expect(result.pagination).toEqual({ page: 2, limit: 2, totalCount: 3 });
  });
});
