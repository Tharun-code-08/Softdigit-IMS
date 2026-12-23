import { Prisma } from '@prisma/client';
import { StockService } from './stock.service';

describe('StockService.resolveBalance', () => {
  it('uses ledger net balance when ledger rows exist', async () => {
    const prisma = {
      stockLedger: {
        aggregate: jest.fn().mockResolvedValue({
          _sum: { inQty: new Prisma.Decimal(50), outQty: new Prisma.Decimal(8) },
          _count: { _all: 3 },
        }),
      },
      stockSummary: {
        findUnique: jest.fn().mockResolvedValue({ currentStock: new Prisma.Decimal(0) }),
      },
    } as any;

    const service = new StockService(prisma);
    const balance = await service.resolveBalance(prisma, 'shop-1', 'prod-1');

    expect(balance.toString()).toBe('42');
    expect(prisma.stockSummary.findUnique).not.toHaveBeenCalled();
  });

  it('falls back to stock summary when no ledger rows exist', async () => {
    const prisma = {
      stockLedger: {
        aggregate: jest.fn().mockResolvedValue({
          _sum: { inQty: new Prisma.Decimal(0), outQty: new Prisma.Decimal(0) },
          _count: { _all: 0 },
        }),
      },
      stockSummary: {
        findUnique: jest.fn().mockResolvedValue({ currentStock: new Prisma.Decimal(15) }),
      },
    } as any;

    const service = new StockService(prisma);
    const balance = await service.resolveBalance(prisma, 'shop-1', 'prod-1');

    expect(balance.toString()).toBe('15');
  });
});

describe('StockService.resolveBalances', () => {
  it('reads each product once: the ledger, then the summary for products with no ledger rows, else zero', async () => {
    const prisma = {
      stockLedger: { groupBy: jest.fn().mockResolvedValue([{ productId: 'p1', _sum: { inQty: new Prisma.Decimal(50), outQty: new Prisma.Decimal(8) } }]) },
      stockSummary: { findMany: jest.fn().mockResolvedValue([{ productId: 'p2', currentStock: new Prisma.Decimal(15) }]) },
    } as any;

    const balances = await new StockService(prisma).resolveBalances(prisma, 'shop-1', ['p1', 'p2', 'p1', 'p3']);

    expect([...balances].map(([id, qty]) => [id, qty.toString()])).toEqual([['p1', '42'], ['p2', '15'], ['p3', '0']]);
    expect(prisma.stockLedger.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.stockSummary.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.stockSummary.findMany.mock.calls[0][0].where).toEqual({ shopId: 'shop-1', productId: { in: ['p2', 'p3'] } });
  });
});
