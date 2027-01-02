import { BadRequestException } from '@nestjs/common';
import { PurchaseOrderStatus, Prisma } from '@prisma/client';
import { assertPoAction } from '../../common/state-machines/assert-action';
import { PurchaseOrderAction } from '../../common/state-machines/document-actions';
import { PurchaseOrdersService } from './purchase-orders.service';

describe('PurchaseOrdersService withLifecycle', () => {
  const service = new PurchaseOrdersService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    { resolve: jest.fn().mockResolvedValue(null), refresh: jest.fn() } as any,
  );

  const withLifecycle = (po: {
    status: PurchaseOrderStatus;
    items: Array<{ productId: string; orderQty: Prisma.Decimal | number }>;
    goodsReceipts?: Array<{ status: string; items?: Array<{ productId: string; quantity: Prisma.Decimal | number }> }>;
    supplierReturns?: Array<{ status: string; items?: Array<{ productId: string; quantity: Prisma.Decimal | number }> }>;
  }) => (service as any).withLifecycle(po);

  it('subtracts posted supplier returns from net received qty', () => {
    const result = withLifecycle({
      status: PurchaseOrderStatus.CONFIRMED,
      items: [{ productId: 'p1', orderQty: new Prisma.Decimal(10) }],
      goodsReceipts: [
        {
          status: 'POSTED',
          items: [{ productId: 'p1', quantity: new Prisma.Decimal(10) }],
        },
      ],
      supplierReturns: [
        {
          status: 'POSTED',
          items: [{ productId: 'p1', quantity: new Prisma.Decimal(4) }],
        },
      ],
    });

    expect(result.lifecycleStatus).toBe('PARTIALLY_RECEIVED');
    expect(Number(result.receiptProgress[0].receivedQty)).toBe(6);
    expect(Number(result.receiptProgress[0].remainingQty)).toBe(4);
  });

  it('returns CONFIRMED when net received is zero after full return', () => {
    const result = withLifecycle({
      status: PurchaseOrderStatus.CONFIRMED,
      items: [{ productId: 'p1', orderQty: new Prisma.Decimal(5) }],
      goodsReceipts: [
        {
          status: 'POSTED',
          items: [{ productId: 'p1', quantity: new Prisma.Decimal(5) }],
        },
      ],
      supplierReturns: [
        {
          status: 'POSTED',
          items: [{ productId: 'p1', quantity: new Prisma.Decimal(5) }],
        },
      ],
    });

    expect(result.lifecycleStatus).toBe('CONFIRMED');
    expect(Number(result.receiptProgress[0].receivedQty)).toBe(0);
  });

  it('shares what came among the lines of one product, in the order they were entered', () => {
    const line = (orderQty: number, minute: number) => ({ productId: 'p1', orderQty: new Prisma.Decimal(orderQty), createdAt: new Date(2027, 0, 1, 9, minute), product: { productCode: 'RICE-5' } });
    const received = (quantity: number) =>
      withLifecycle({
        status: PurchaseOrderStatus.CONFIRMED,
        // The line entered second is read first.
        items: [line(5, 2), line(10, 1)],
        goodsReceipts: [{ status: 'POSTED', items: [{ productId: 'p1', quantity: new Prisma.Decimal(quantity) }] }],
      });
    const rows = (result: any) => result.receiptProgress.map((row: any) => [row.productCode, Number(row.orderedQty), Number(row.receivedQty), Number(row.remainingQty)]);

    // 12 of 15: the received quantity is the product's, what is left is the line's.
    expect(rows(received(12))).toEqual([['RICE-5', 10, 12, 0], ['RICE-5', 5, 12, 3]]);
    expect(received(12).lifecycleStatus).toBe('PARTIALLY_RECEIVED');
    expect(received(15).lifecycleStatus).toBe('FULLY_RECEIVED');
  });

  it('gives the stock unit of each product, which a line is in unless it was entered in another one', () => {
    const product = { id: 'p1', productCode: 'RICE-5', description: 'Rice 5 kg', uom: 'BAG' };
    const line = { id: 'l1', productId: 'p1', currentStock: 0, minStock: 0, suggestedQty: 0, orderQty: 10, rate: 50, lineValue: 500, entryUom: null, product };
    const shown = (service as any).serialize(withLifecycle({ status: PurchaseOrderStatus.CONFIRMED, items: [line] }));
    expect(shown.items[0]).toMatchObject({ entryUom: null, product });
  });

  it('counts a return whose goods the supplier has accepted', () => {
    const result = withLifecycle({
      status: PurchaseOrderStatus.CONFIRMED,
      items: [{ productId: 'p1', orderQty: 10 }],
      goodsReceipts: [{ status: 'POSTED', items: [{ productId: 'p1', quantity: 10 }] }],
      supplierReturns: [{ status: 'DONE', items: [{ productId: 'p1', quantity: 4 }] }, { status: 'SUBMITTED', items: [{ productId: 'p1', quantity: 2 }] }],
    });
    expect(result.lifecycleStatus).toBe('PARTIALLY_RECEIVED');
    expect(Number(result.receiptProgress[0].remainingQty)).toBe(4);
  });

  it.each([
    ['TO_RECEIVE', ['CONFIRMED', 'PARTIALLY_RECEIVED']],
    ['PARTIALLY_RECEIVED', ['PARTIALLY_RECEIVED']],
  ])('filters the list by %s', async (lifecycle, states) => {
    const $queryRaw = jest.fn().mockResolvedValue([{ id: 'po-1' }]);
    const asked = new PurchaseOrdersService({ $queryRaw } as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    await expect((asked as any).lifecycleWhere(lifecycle, ['shop-1'])).resolves.toEqual({ status: 'CONFIRMED', id: { in: ['po-1'] } });
    const { values } = $queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(values.filter((value) => ['CONFIRMED', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED'].includes(value as string))).toEqual(states);
  });

  it('allows supplier send only for CONFIRMED purchase orders', () => {
    expect(() => assertPoAction(PurchaseOrderStatus.CONFIRMED, PurchaseOrderAction.SEND)).not.toThrow();
    expect(() => assertPoAction(PurchaseOrderStatus.DRAFT, PurchaseOrderAction.SEND)).toThrow(
      BadRequestException,
    );
    expect(() => assertPoAction(PurchaseOrderStatus.CANCELLED, PurchaseOrderAction.SEND)).toThrow(
      BadRequestException,
    );
  });
});

describe('PurchaseOrdersService financial integrity', () => {
  const prisma = {
    goodsReceiptHeader: { count: jest.fn() },
    supplierBillHeader: { count: jest.fn() },
    supplierPayment: { count: jest.fn() },
    supplierReturn: { count: jest.fn() },
  };

  const service = new PurchaseOrdersService(
    prisma as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    { resolve: jest.fn().mockResolvedValue(null), refresh: jest.fn() } as any,
  );

  const existing = {
    supplier: 'Acme',
    rfqId: null,
    shopId: 'shop-1',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.goodsReceiptHeader.count.mockResolvedValue(0);
    prisma.supplierBillHeader.count.mockResolvedValue(0);
    prisma.supplierPayment.count.mockResolvedValue(0);
    prisma.supplierReturn.count.mockResolvedValue(0);
  });

  it('blocks cancel when supplier bills exist', async () => {
    prisma.supplierBillHeader.count.mockResolvedValue(1);

    await expect(
      (service as any).assertPoMutationAllowed({
        poId: 'po-1',
        action: 'cancel',
        existing,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('blocks supplier change when downstream documents exist', async () => {
    prisma.goodsReceiptHeader.count.mockResolvedValue(2);

    await expect(
      (service as any).assertPoMutationAllowed({
        poId: 'po-1',
        action: 'update',
        existing,
        dto: { supplier: 'Other Supplier' },
      }),
    ).rejects.toThrow(/Cannot change supplier/);
  });

  it('blocks line item changes when downstream documents exist', async () => {
    prisma.supplierPayment.count.mockResolvedValue(1);

    await expect(
      (service as any).assertPoMutationAllowed({
        poId: 'po-1',
        action: 'update',
        existing,
        dto: { items: [{ productId: 'p1', orderQty: 1, rate: 10 }] },
      }),
    ).rejects.toThrow(/Cannot change line items/);
  });
});

describe('PurchaseOrdersService sendToSupplierSafe', () => {
  it('returns a failure payload instead of throwing', async () => {
    const service = new PurchaseOrdersService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { resolve: jest.fn().mockResolvedValue(null), refresh: jest.fn() } as any,
    );
    jest.spyOn(service, 'sendToSupplier').mockRejectedValue(new BadRequestException('Supplier email is missing'));

    const result = await service.sendToSupplierSafe({ id: 'user-1' } as any, 'po-1');

    expect(result.sent).toBe(false);
    expect(result.queued).toBe(false);
    expect(result.message).toMatch(/Supplier email is missing/);
  });
});

describe('PurchaseOrdersService one-time supplier', () => {
  const make = (prisma: any = {}) =>
    new PurchaseOrdersService(
      prisma,
      {} as any,
      {} as any,
      { assertFeature: jest.fn().mockResolvedValue(undefined) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { resolve: jest.fn().mockResolvedValue(null), refresh: jest.fn() } as any,
    );
  const db = () => ({ supplier: { upsert: jest.fn().mockResolvedValue({ id: 'ots', supplierName: 'One Time Supplier', supplierCode: 'ONE-TIME' }) } });
  const link = (service: PurchaseOrdersService, tx: any, dto: Record<string, unknown>) => (service as any).oneTimeSupplierLink(tx, 'co-1', 'u1', dto);

  it('books the order to the company\'s One Time Supplier record and keeps the seller\'s own details', async () => {
    const tx = db();
    const result = await link(make(), tx, { oneTimeSupplierName: ' Ravi  Traders ', oneTimeSupplierPhone: '+91 98765 43210', oneTimeSupplierEmail: 'Ravi@Example.com' });
    expect(tx.supplier.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId_supplierCode: { companyId: 'co-1', supplierCode: 'ONE-TIME' } } }));
    expect(result).toEqual({
      supplierId: 'ots',
      supplier: 'One Time Supplier',
      oneTimeSupplierName: 'Ravi Traders',
      oneTimeSupplierPhone: '+919876543210',
      oneTimeSupplierEmail: 'ravi@example.com',
    });
  });

  it('needs a name and mobile number, and takes the email as optional', async () => {
    const service = make();
    await expect(link(service, db(), { oneTimeSupplierName: 'Ravi Traders' })).rejects.toThrow(/mobile number/);
    await expect(link(service, db(), { oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierPhone: '9876543210', oneTimeSupplierEmail: 'not-an-email' })).rejects.toThrow(/valid email/);
    await expect(link(service, db(), { oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierPhone: '9876543210' })).resolves.toEqual(expect.objectContaining({ oneTimeSupplierEmail: null }));
  });

  it('refuses an RFQ or contract order, and another supplier\'s id', async () => {
    const service = make();
    const details = { oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierPhone: '9876543210' };
    await expect(link(service, db(), { ...details, rfqId: 'rfq-1' })).rejects.toThrow(/direct order/);
    await expect(link(service, db(), { ...details, supplierId: 'sup-9' })).rejects.toThrow(/leave supplierId out/);
  });

  it('blocks changing the one-time supplier once receipts or bills exist, but not re-sending the same name', async () => {
    const prisma = {
      goodsReceiptHeader: { count: jest.fn().mockResolvedValue(1) },
      supplierBillHeader: { count: jest.fn().mockResolvedValue(0) },
      supplierPayment: { count: jest.fn().mockResolvedValue(0) },
      supplierReturn: { count: jest.fn().mockResolvedValue(0) },
    };
    const service = make(prisma);
    const existing = { supplier: 'One Time Supplier', rfqId: null, shopId: 'shop-1', oneTimeSupplierName: 'Ravi Traders' };
    await expect(
      (service as any).assertPoMutationAllowed({ poId: 'po-1', action: 'update', existing, dto: { oneTimeSupplierName: 'Someone Else' } }),
    ).rejects.toThrow(/Cannot change the one-time supplier/);
    await expect(
      (service as any).assertPoMutationAllowed({ poId: 'po-1', action: 'update', existing, dto: { oneTimeSupplierName: ' Ravi  Traders ' } }),
    ).resolves.not.toThrow();
  });

  it('will not send a one-time order that has no email address', async () => {
    const prisma = { shop: { findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1', company: { companyName: 'Buyer' } }) }, supplier: { findFirst: jest.fn() } };
    const service = make(prisma);
    jest.spyOn(service, 'get').mockResolvedValue({ id: 'po-1', shopId: 'shop-1', status: PurchaseOrderStatus.CONFIRMED, supplier: 'One Time Supplier', oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierEmail: null } as any);
    await expect(service.sendToSupplier({ id: 'u1' } as any, 'po-1')).rejects.toThrow(/No email for the one-time supplier "Ravi Traders"/);
    expect(prisma.supplier.findFirst).not.toHaveBeenCalled();
  });
});
