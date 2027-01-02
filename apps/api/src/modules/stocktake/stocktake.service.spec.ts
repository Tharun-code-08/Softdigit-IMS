import { Prisma } from '@prisma/client';
import { StocktakeService } from './stocktake.service';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';
import { manyFrom, withBatchedBalances } from '../stock/batched-reads.testing';

describe('StocktakeService', () => {
  const counter = { id: 'counter', email: 'counter@example.com', role: 'STAFF', shopId: 'shop1', companyId: 'company1', tenantShopIds: ['shop1'], permissions: ['shop:write'] } as any;
  const approver = { ...counter, id: 'approver', role: 'ADMIN' };

  function setup() {
    const tx: any = {
      stockCountHold: { deleteMany: jest.fn(), findMany: jest.fn().mockResolvedValue([{ productId: 'p1' }]) },
      // The books' category lookup: products answer with no category, so the stock line stays unmapped.
      product: { findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id }))) },
      productPlant: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1', product: { productCode: 'SKU-1', description: 'Item', category: 'General' } }]) },
      stockCountSession: { create: jest.fn().mockResolvedValue({ id: 'st1', sessionNumber: 'STC-1', status: 'DRAFT', items: [{ id: 'item1', productId: 'p1' }] }), update: jest.fn().mockResolvedValue({ id: 'st1', status: 'PENDING_APPROVAL', items: [] }), findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      stockCountItem: { update: jest.fn().mockResolvedValue({ id: 'item1', countedQty: 5 }) },
      approvalRequest: { create: jest.fn().mockResolvedValue({ id: 'approval1' }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      stockSummary: { findMany: manyFrom(async () => ({ avgCost: new Prisma.Decimal(10) }), 'productId') },
      // Variances move stock today in the shop's calendar: no settings found, so India's.
      shop: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const prisma: any = { $transaction: jest.fn((work: any) => work(tx)), user: { findFirst: jest.fn().mockResolvedValue({ id: 'approver' }) }, stockCountSession: { findUnique: jest.fn() } };
    const stock: any = withBatchedBalances({ resolveBalance: jest.fn().mockResolvedValue(new Prisma.Decimal(4)), postMovementOnce: jest.fn() });
    const valuation: any = { costingMethodFor: jest.fn().mockResolvedValue('AVERAGE'), postInflow: jest.fn().mockResolvedValue({ movement: { value: null } }), postOutflow: jest.fn().mockResolvedValue({ movement: { value: null } }) };
    const numbers: any = { nextConfiguredNumber: jest.fn().mockResolvedValue('STC-1') };
    const audit: any = { logTenant: jest.fn() };
    return { service: new StocktakeService(prisma, stock, valuation, numbers, audit, ledgerPortStub() as never), prisma, tx, stock, valuation };
  }

  it('gives back the count that the same key made before, and makes no second one', async () => {
    const { service, tx } = setup();
    tx.idempotencyKey = { findUnique: jest.fn().mockResolvedValue({ result: { id: 'st1' }, expiresAt: null }) };
    tx.stockCountSession.findUniqueOrThrow = jest.fn().mockResolvedValue({ id: 'st1', shopId: 'shop1', companyId: 'company1', items: [] });
    await expect(service.create(counter, { approvalAssigneeId: approver.id }, 'key-1')).resolves.toMatchObject({ id: 'st1', clashes: [] });
    expect(tx.stockCountSession.findUniqueOrThrow).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'st1' } }));
    expect(tx.stockCountSession.create).not.toHaveBeenCalled();
  });

  it('posts a surplus at the current average cost through the stock ledger', async () => {
    const { service, prisma, tx, valuation } = setup();
    prisma.stockCountSession.findUnique.mockResolvedValue({ id: 'st1', shopId: 'shop1', companyId: 'company1', status: 'APPROVED', startedById: counter.id, approvalAssigneeId: approver.id, approvalId: 'approval1', sessionNumber: 'STC-1', items: [{ id: 'item1', productId: 'p1', expectedQty: new Prisma.Decimal(4), countedQty: new Prisma.Decimal(5), varianceReason: 'Found stock', countedAt: new Date() }] });
    tx.stockCountSession.findUnique.mockResolvedValue({ id: 'st1', shopId: 'shop1', status: 'APPROVED', sessionNumber: 'STC-1', items: [{ id: 'item1', productId: 'p1', expectedQty: new Prisma.Decimal(4), countedQty: new Prisma.Decimal(5), varianceReason: 'Found stock', countedAt: new Date() }] });
    await service.post(approver, 'st1');
    expect(valuation.postInflow).toHaveBeenCalledWith(tx, expect.objectContaining({ type: 'ADJUSTMENT', qty: new Prisma.Decimal(1), unitCost: new Prisma.Decimal(10), sourceType: 'STOCKTAKE', idempotencyKey: 'stocktake:st1:item1' }));
    expect(valuation.postOutflow).not.toHaveBeenCalled();
    expect(tx.stockCountSession.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'POSTED' }) }));
  });

  it("posts a shortfall at cost using the shop's own costing method", async () => {
    const { service, prisma, tx, valuation } = setup();
    valuation.costingMethodFor.mockResolvedValue('FIFO');
    const items = [{ id: 'item1', productId: 'p1', expectedQty: new Prisma.Decimal(5), countedQty: new Prisma.Decimal(3), varianceReason: 'Missing', countedAt: new Date() }];
    prisma.stockCountSession.findUnique.mockResolvedValue({ id: 'st1', shopId: 'shop1', companyId: 'company1', status: 'APPROVED', startedById: counter.id, approvalAssigneeId: approver.id, approvalId: 'approval1', sessionNumber: 'STC-1', items });
    tx.stockCountSession.findUnique.mockResolvedValue({ id: 'st1', shopId: 'shop1', status: 'APPROVED', sessionNumber: 'STC-1', items });
    await service.post(approver, 'st1');
    expect(valuation.postOutflow).toHaveBeenCalledWith(tx, expect.objectContaining({ type: 'ADJUSTMENT', qty: new Prisma.Decimal(2), method: 'FIFO', sourceType: 'STOCKTAKE' }));
    expect(valuation.postInflow).not.toHaveBeenCalled();
  });

  it('never posts a line nobody counted', async () => {
    const { service, prisma, tx, valuation } = setup();
    const items = [{ id: 'item1', productId: 'p1', expectedQty: new Prisma.Decimal(5), countedQty: new Prisma.Decimal(0), countedAt: null }];
    const session = { id: 'st1', shopId: 'shop1', companyId: 'company1', status: 'APPROVED', sessionNumber: 'STC-1', items };
    prisma.stockCountSession.findUnique.mockResolvedValue(session);
    tx.stockCountSession.findUnique.mockResolvedValue(session);
    await service.post(approver, 'st1');
    expect(valuation.postOutflow).not.toHaveBeenCalled();
    expect(valuation.postInflow).not.toHaveBeenCalled();
  });

  it('refuses approval by someone who counted a line', async () => {
    const { service, tx } = setup();
    tx.stockCountSession.findUniqueOrThrow = jest.fn().mockResolvedValue({ id: 'st1', startedById: 'x', assignedCounterIds: [], items: [{ countedById: approver.id }] });
    await expect(service.applyApproval(tx, 'st1', approver.id, [])).rejects.toThrow('Self-approval');
  });
});
