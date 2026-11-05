import { Prisma } from '@prisma/client';
import { StocktakeService } from './stocktake.service';

describe('StocktakeService', () => {
  const counter = { id: 'counter', email: 'counter@example.com', role: 'STAFF', shopId: 'shop1', companyId: 'company1', tenantShopIds: ['shop1'], permissions: ['shop:write'] } as any;
  const approver = { ...counter, id: 'approver', role: 'ADMIN' };

  function setup() {
    const tx: any = {
      productPlant: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1', product: { productCode: 'SKU-1', description: 'Item', category: 'General' } }]) },
      stockCountSession: { create: jest.fn().mockResolvedValue({ id: 'st1', sessionNumber: 'STC-1', status: 'DRAFT', items: [{ id: 'item1', productId: 'p1' }] }), update: jest.fn().mockResolvedValue({ id: 'st1', status: 'PENDING_APPROVAL', items: [] }), findUnique: jest.fn() },
      stockCountItem: { update: jest.fn().mockResolvedValue({ id: 'item1', countedQty: 5 }) },
      approvalRequest: { create: jest.fn().mockResolvedValue({ id: 'approval1' }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      stockSummary: { findUnique: jest.fn().mockResolvedValue({ avgCost: new Prisma.Decimal(10) }) },
    };
    const prisma: any = { $transaction: jest.fn((work: any) => work(tx)), user: { findFirst: jest.fn().mockResolvedValue({ id: 'approver' }) }, stockCountSession: { findUnique: jest.fn() } };
    const stock: any = { resolveBalance: jest.fn().mockResolvedValue(new Prisma.Decimal(4)), postMovementOnce: jest.fn() };
    const costing: any = { recordOutflow: jest.fn(), recordInflow: jest.fn() };
    const numbers: any = { nextConfiguredNumber: jest.fn().mockResolvedValue('STC-1') };
    const audit: any = { logTenant: jest.fn() };
    return { service: new StocktakeService(prisma, stock, costing, numbers, audit), prisma, tx, stock, costing };
  }

  it('creates a snapshot without changing inventory', async () => {
    const { service, tx, stock } = setup();
    await service.create(counter, { approvalAssigneeId: 'approver', countType: 'FULL' } as any);
    expect(tx.stockCountSession.create).toHaveBeenCalled();
    expect(stock.postMovementOnce).not.toHaveBeenCalled();
  });

  it('requires a separate approver and creates an approval record on submit', async () => {
    const { service, prisma, tx } = setup();
    prisma.stockCountSession.findUnique.mockResolvedValue({ id: 'st1', shopId: 'shop1', companyId: 'company1', status: 'COUNTING', startedById: counter.id, approvalAssigneeId: approver.id, approvalId: null, sessionNumber: 'STC-1', items: [] });
    await service.submit(counter, 'st1');
    expect(tx.approvalRequest.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ referenceId: 'st1', status: 'PENDING' }) }));
  });

  it('posts an approved variance exactly once through the stock ledger', async () => {
    const { service, prisma, tx, stock } = setup();
    prisma.stockCountSession.findUnique.mockResolvedValue({ id: 'st1', shopId: 'shop1', companyId: 'company1', status: 'APPROVED', startedById: counter.id, approvalAssigneeId: approver.id, approvalId: 'approval1', sessionNumber: 'STC-1', items: [{ id: 'item1', productId: 'p1', expectedQty: new Prisma.Decimal(4), countedQty: new Prisma.Decimal(5), varianceReason: 'Found stock' }] });
    tx.stockCountSession.findUnique.mockResolvedValue({ id: 'st1', shopId: 'shop1', status: 'APPROVED', sessionNumber: 'STC-1', items: [{ id: 'item1', productId: 'p1', expectedQty: new Prisma.Decimal(4), countedQty: new Prisma.Decimal(5), varianceReason: 'Found stock' }] });
    await service.post(approver, 'st1');
    expect(stock.postMovementOnce).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type: 'ADJUSTMENT', inQty: expect.anything(), sourceType: 'STOCKTAKE' }));
    expect(tx.stockCountSession.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'POSTED' }) }));
  });
});
