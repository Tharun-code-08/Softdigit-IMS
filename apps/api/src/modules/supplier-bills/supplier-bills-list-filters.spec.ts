import { RoleName } from '@prisma/client';
import { SupplierBillsService } from './supplier-bills.service';

// Apps plan S14: the bills list filters by purchase order and goods receipt.

describe('SupplierBillsService.list filters', () => {
  function setup() {
    const prisma = { supplierBillHeader: { findMany: jest.fn().mockResolvedValue([]) } };
    const service = new SupplierBillsService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    return { service, prisma };
  }
  const user = { id: 'u1', companyId: 'co-1', shopId: 's1', role: RoleName.OWNER } as never;

  it("narrows to one purchase order's bills", async () => {
    const { service, prisma } = setup();
    await service.list(user, { purchase_order_id: 'po-1' });
    expect(prisma.supplierBillHeader.findMany.mock.calls[0][0].where).toMatchObject({ purchaseOrderId: 'po-1' });
  });

  it("narrows to one goods receipt's bills", async () => {
    const { service, prisma } = setup();
    await service.list(user, { goods_receipt_id: 'gr-1' });
    const where = prisma.supplierBillHeader.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ goodsReceiptId: 'gr-1' });
    expect(where.purchaseOrderId).toBeUndefined();
  });
});
