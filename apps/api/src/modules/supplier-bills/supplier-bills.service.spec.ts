import { ConflictException } from '@nestjs/common';
import { DocumentStatus, Prisma, SupplierBillStatus } from '@prisma/client';
import { SupplierBillsService } from './supplier-bills.service';

describe('SupplierBillsService.createFromGoodsReceipt', () => {
  function setup() {
    const tx = {
      $executeRaw: jest.fn(),
      goodsReceiptHeader: { findUnique: jest.fn() },
      supplier: { findUnique: jest.fn(), findFirst: jest.fn() },
      supplierBillHeader: { create: jest.fn(), count: jest.fn().mockResolvedValue(0) },
    };
    const prisma = {
      $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    } as any;

    const service = new SupplierBillsService(
      prisma,
      { log: jest.fn() } as any,
      { nextConfiguredNumber: jest.fn().mockResolvedValue('SBILL-001') } as any,
      {} as any,
      { sendSupplierBillEmail: jest.fn() } as any, { post: jest.fn().mockResolvedValue(null), reverseOrMirror: jest.fn().mockResolvedValue(null), cashOrBankAccount: jest.fn().mockResolvedValue(null) } as never, { applySchedule: jest.fn().mockResolvedValue(null), assertWithinCreditLimit: jest.fn().mockResolvedValue({ overridden: false }) } as never,
      { createForDocument: jest.fn().mockResolvedValue([]), cancelForDocument: jest.fn().mockResolvedValue(0) } as never,
      { checkPosted: jest.fn().mockResolvedValue([]) } as never,
    );

    return { service, tx };
  }

  const user = { id: 'user-1', shopId: 'shop-1', companyId: 'co-1' } as any;

  it('rejects billing a draft goods receipt', async () => {
    const { service, tx } = setup();
    tx.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 'shop-1',
      status: DocumentStatus.DRAFT,
      supplierName: 'Acme',
      items: [
        {
          productId: 'p1',
          quantity: new Prisma.Decimal(1),
          uom: 'pcs',
          purchaseRate: new Prisma.Decimal(10),
          lineValue: new Prisma.Decimal(10),
        },
      ],
      supplierBills: [],
      shop: { id: 'shop-1', companyId: 'co-1' },
    });

    await expect(service.createFromGoodsReceipt(user, 'gr-1')).rejects.toThrow(
      /CREATE_BILL is not allowed in status DRAFT/,
    );
  });

  it('rejects duplicate billing for the same goods receipt', async () => {
    const { service, tx } = setup();
    tx.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 'shop-1',
      status: DocumentStatus.POSTED,
      grDate: new Date('2026-05-01'),
      supplierName: 'Acme',
      purchaseOrderId: null,
      items: [
        {
          productId: 'p1',
          quantity: new Prisma.Decimal(1),
          uom: 'pcs',
          purchaseRate: new Prisma.Decimal(10),
          lineValue: new Prisma.Decimal(10),
        },
      ],
      supplierBills: [{ id: 'bill-1', status: SupplierBillStatus.ISSUED }],
      shop: { id: 'shop-1', companyId: 'co-1' },
    });
    tx.supplierBillHeader.count.mockResolvedValue(1);
    tx.supplier.findFirst.mockResolvedValue({ id: 'sup-1' });

    await expect(service.createFromGoodsReceipt(user, 'gr-1')).rejects.toThrow(ConflictException);
  });
});

describe('SupplierBillsService.voidBill', () => {
  function setup() {
    const tx = {
      // The bill's row lock, taken before the TDS challan guard.
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'bill-1' }]),
      // No TDS challan paid this bill's TDS (slice 9.5): checked inside the void, with the bill locked.
      tdsChallanAllocation: { findFirst: jest.fn().mockResolvedValue(null) },
      supplierBillHeader: {
        updateMany: jest.fn(),
        findUniqueOrThrow: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
      supplierPayment: { count: jest.fn().mockResolvedValue(0) },
      supplierBillHeader: {
        findUnique: jest.fn(),
      },
    } as any;

    const service = new SupplierBillsService(
      prisma,
      { log: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any, { post: jest.fn().mockResolvedValue(null), reverseOrMirror: jest.fn().mockResolvedValue(null), cashOrBankAccount: jest.fn().mockResolvedValue(null) } as never, { applySchedule: jest.fn().mockResolvedValue(null), assertWithinCreditLimit: jest.fn().mockResolvedValue({ overridden: false }) } as never,
      { createForDocument: jest.fn().mockResolvedValue([]), cancelForDocument: jest.fn().mockResolvedValue(0) } as never,
      { checkPosted: jest.fn().mockResolvedValue([]) } as never,
    );

    return { service, prisma, tx };
  }

  const user = { id: 'user-1', shopId: 'shop-1', companyId: 'co-1' } as any;

  it('voids an unpaid issued bill', async () => {
    const { service, prisma, tx } = setup();
    jest.spyOn(service, 'get').mockResolvedValue({
      id: 'bill-1',
      shopId: 'shop-1',
      status: SupplierBillStatus.ISSUED,
      paidValue: new Prisma.Decimal(0),
      remarks: 'Freight to be claimed',
    } as any);
    prisma.supplierBillHeader.findUnique.mockResolvedValue({ paidValue: new Prisma.Decimal(0) });
    tx.supplierBillHeader.updateMany.mockResolvedValue({ count: 1 });
    tx.supplierBillHeader.findUniqueOrThrow.mockResolvedValue({
      id: 'bill-1',
      billNumber: 'SB-1',
      shopId: 'shop-1',
      supplierId: 'sup-1',
      totalValue: new Prisma.Decimal(100),
      status: SupplierBillStatus.VOID,
    });

    const result = await service.voidBill(user, 'bill-1', { reason: 'Duplicate bill' });

    expect(result.status).toBe(SupplierBillStatus.VOID);
    // The reason goes under the bill's own remarks, not over them.
    expect(tx.supplierBillHeader.updateMany.mock.calls[0][0].data.remarks).toBe('Freight to be claimed\nVoided: Duplicate bill');
  });

  it('blocks void when payments exist', async () => {
    const { service, prisma } = setup();
    jest.spyOn(service, 'get').mockResolvedValue({
      id: 'bill-1',
      shopId: 'shop-1',
      status: SupplierBillStatus.ISSUED,
      paidValue: new Prisma.Decimal(0),
    } as any);
    prisma.supplierPayment.count.mockResolvedValue(1);
    prisma.supplierBillHeader.findUnique.mockResolvedValue({ paidValue: new Prisma.Decimal(100) });

    await expect(service.voidBill(user, 'bill-1')).rejects.toThrow(/payment\(s\) exist/);
  });

  it('refuses a bill whose TDS a challan paid, checked inside the void after locking the bill', async () => {
    const { service, prisma, tx } = setup();
    jest.spyOn(service, 'get').mockResolvedValue({ id: 'bill-1', billNumber: 'SB-1', shopId: 'shop-1', status: SupplierBillStatus.ISSUED, paidValue: new Prisma.Decimal(0) } as any);
    prisma.supplierBillHeader.findUnique.mockResolvedValue({ paidValue: new Prisma.Decimal(0) });
    // Matching a bill to a challan locks it too: the guard reads only once the lock is held.
    const order: string[] = [];
    tx.$queryRaw.mockImplementation(async () => {
      order.push('lock');
      return [{ id: 'bill-1' }];
    });
    tx.tdsChallanAllocation.findFirst.mockImplementation(async () => {
      order.push('guard');
      return { challan: { bsrCode: '0510032', challanSerial: '00123', depositDate: new Date('2026-12-05T00:00:00.000Z') } };
    });

    await expect(service.voidBill(user, 'bill-1')).rejects.toThrow('The TDS on bill SB-1 was paid with challan 0510032 / 2026-12-05 / 00123: take it off the challan first');
    expect(order).toEqual(['lock', 'guard']);
    expect(tx.supplierBillHeader.updateMany).not.toHaveBeenCalled();
  });
});
