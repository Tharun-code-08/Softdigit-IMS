import { Prisma, TransactionType } from '@prisma/client';
import { StockValuationService } from './stock-valuation.service';

const D = (v: string | number) => new Prisma.Decimal(v);

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
}

function setup() {
  const statements: string[] = [];
  const tx: any = {
    $executeRawUnsafe: jest.fn(async (sql: string) => {
      statements.push(sql);
      return 0;
    }),
    $executeRaw: jest.fn().mockResolvedValue(1),
    shop: { findUnique: jest.fn().mockResolvedValue({ costingMethod: 'FIFO' }) },
    stockLedger: { findUnique: jest.fn() },
    stockSummary: { findUnique: jest.fn().mockResolvedValue({ currentStock: D(10), stockValue: D('100.00') }) },
  };
  const stock: any = { postMovement: jest.fn(async (_tx: unknown, payload: any) => ({ id: 'ledger-1', ...payload })) };
  const costing: any = {
    recordOutflow: jest.fn().mockResolvedValue({ totalCost: D('30.0300'), unitCost: D('10.01') }),
    recordInflow: jest.fn(),
  };
  return { service: new StockValuationService(stock, costing), tx, stock, costing, statements };
}

const base = {
  type: TransactionType.GOODS_ISSUE,
  ref: 'GI-1',
  date: new Date('2026-11-14T00:00:00Z'),
  shopId: 'shop-1',
  productId: 'prod-1',
  userId: 'user-1',
  idempotencyKey: 'gi:1:1',
};

describe('StockValuationService', () => {
  it('posts an outflow at the exact cost consumed, not unit rate × qty', async () => {
    const { service, tx, stock, costing, statements } = setup();
    const result = await service.postOutflow(tx, { ...base, qty: 3 });

    expect(costing.recordOutflow).toHaveBeenCalledWith(tx, expect.objectContaining({ shopId: 'shop-1', qty: D(3), method: 'FIFO' }));
    expect(stock.postMovement).toHaveBeenCalledWith(tx, expect.objectContaining({ inQty: 0, outQty: D(3), unitRate: D('10.01'), value: D('30.03'), idempotencyKey: 'gi:1:1' }));
    expect(result).toEqual(expect.objectContaining({ totalCost: D('30.03'), replayed: false }));
    expect(statements).toEqual(['SAVEPOINT sp_costed_movement', 'RELEASE SAVEPOINT sp_costed_movement']);
  });

  it("uses the caller's costing method without looking up the shop", async () => {
    const { service, tx } = setup();
    await service.postOutflow(tx, { ...base, qty: 1, method: 'AVERAGE' });
    expect(tx.shop.findUnique).not.toHaveBeenCalled();
  });

  it('AVERAGE: takes a proportional share of the book value, under the ledger lock', async () => {
    const { service, tx, stock, costing } = setup();
    tx.stockSummary.findUnique.mockResolvedValue({ currentStock: D(3), stockValue: D('30.02') });
    const result = await service.postOutflow(tx, { ...base, qty: 1, method: 'AVERAGE' });
    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.stockSummary.findUnique.mock.invocationCallOrder[0]);
    expect(costing.recordOutflow).not.toHaveBeenCalled();
    // 30.02 × 1/3 = 10.0067 -> 10.01
    expect(result.totalCost).toEqual(D('10.01'));
    expect(stock.postMovement).toHaveBeenCalledWith(tx, expect.objectContaining({ value: D('10.01') }));
  });

  it('AVERAGE: the outflow that empties stock takes the remaining book value, so no rounding is left behind', async () => {
    const { service, tx } = setup();
    // 1 @ 10.00 + 2 @ 10.01 sold one at a time: the last unit takes what is left.
    tx.stockSummary.findUnique.mockResolvedValue({ currentStock: D(1), stockValue: D('10.01') });
    const result = await service.postOutflow(tx, { ...base, qty: 1, method: 'AVERAGE' });
    expect(result.totalCost).toEqual(D('10.01'));
  });

  it('FIFO: the outflow that empties stock takes the remaining book value, not the layer cost', async () => {
    const { service, tx, costing } = setup();
    tx.stockSummary.findUnique.mockResolvedValue({ currentStock: D(3), stockValue: D('30.04') });
    const result = await service.postOutflow(tx, { ...base, qty: 3, method: 'FIFO' });
    expect(costing.recordOutflow).toHaveBeenCalled();
    expect(result.totalCost).toEqual(D('30.04'));
  });

  it('never takes out more than the book value holds', async () => {
    const { service, tx } = setup();
    tx.stockSummary.findUnique.mockResolvedValue({ currentStock: D(10), stockValue: D('5.00') });
    const result = await service.postOutflow(tx, { ...base, qty: 3, method: 'FIFO' });
    expect(result.totalCost).toEqual(D('5.00'));
  });

  it('on a replayed key rolls the savepoint back (undoing consumed layers) and returns the existing row', async () => {
    const { service, tx, stock, statements } = setup();
    stock.postMovement.mockRejectedValueOnce(uniqueViolation());
    tx.stockLedger.findUnique.mockResolvedValue({ id: 'ledger-0', value: D('30.03'), unitRate: D('10.01') });

    const result = await service.postOutflow(tx, { ...base, qty: 3 });

    expect(statements).toEqual(['SAVEPOINT sp_costed_movement', 'ROLLBACK TO SAVEPOINT sp_costed_movement']);
    expect(tx.stockLedger.findUnique).toHaveBeenCalledWith({ where: { idempotencyKey: 'gi:1:1' } });
    expect(result).toEqual(expect.objectContaining({ replayed: true, totalCost: D('30.03') }));
    expect(result.movement.id).toBe('ledger-0');
  });

  it('rethrows errors that are not a replay, after rolling back', async () => {
    const { service, tx, costing, statements } = setup();
    costing.recordOutflow.mockRejectedValueOnce(new Error('boom'));
    await expect(service.postOutflow(tx, { ...base, qty: 3 })).rejects.toThrow('boom');
    expect(statements).toContain('ROLLBACK TO SAVEPOINT sp_costed_movement');
  });

  it('posts an inflow first, then costs it against that ledger row', async () => {
    const { service, tx, stock, costing } = setup();
    const result = await service.postInflow(tx, { ...base, type: TransactionType.OPENING, qty: 4, unitCost: D('2.3333') });

    expect(stock.postMovement).toHaveBeenCalledWith(tx, expect.objectContaining({ inQty: D(4), outQty: 0, unitRate: D('2.3333'), value: D('9.33') }));
    expect(costing.recordInflow).toHaveBeenCalledWith(tx, expect.objectContaining({ qty: D(4), unitCost: D('2.3333'), method: 'FIFO', ledgerId: 'ledger-1' }));
    expect(stock.postMovement.mock.invocationCallOrder[0]).toBeLessThan(costing.recordInflow.mock.invocationCallOrder[0]);
    expect(result.totalCost).toEqual(D('9.33'));
  });

  it('does not cost a replayed inflow twice', async () => {
    const { service, tx, stock, costing } = setup();
    stock.postMovement.mockRejectedValueOnce(uniqueViolation());
    tx.stockLedger.findUnique.mockResolvedValue({ id: 'ledger-0', value: D('9.33'), unitRate: D('2.33') });
    const result = await service.postInflow(tx, { ...base, qty: 4, unitCost: D('2.3333') });
    expect(costing.recordInflow).not.toHaveBeenCalled();
    expect(result.replayed).toBe(true);
  });
});
