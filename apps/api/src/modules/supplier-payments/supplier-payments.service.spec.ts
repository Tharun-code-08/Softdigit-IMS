import { ConflictException } from '@nestjs/common';
import { Prisma, SupplierBillStatus } from '@prisma/client';
import { SupplierPaymentsService } from './supplier-payments.service';

describe('SupplierPaymentsService.reverse', () => {
  function setup() {
    const tx = {
      supplierPayment: {
        findUnique: jest.fn(),
        delete: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      supplierBillHeader: {
        updateMany: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    } as any;

    const service = new SupplierPaymentsService(
      prisma,
      { log: jest.fn(), logTenant: jest.fn(), logPlatform: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any, { post: jest.fn().mockResolvedValue(null), reverseOrMirror: jest.fn().mockResolvedValue(null), cashOrBankAccount: jest.fn().mockResolvedValue(null), activeCompany: jest.fn().mockResolvedValue(null) } as never,
    );

    return { service, tx };
  }

  const user = { id: 'user-1', shopId: 'shop-1', companyId: 'co-1' } as any;

  it('reverses a payment and restores bill to ISSUED when fully unpaid', async () => {
    const { service, tx } = setup();
    tx.supplierPayment.findUnique.mockResolvedValue({
      id: 'pay-1',
      shopId: 'shop-1',
      amount: new Prisma.Decimal(100),
      supplierBill: {
        id: 'bill-1',
        status: SupplierBillStatus.PAID,
        totalValue: new Prisma.Decimal(100),
        paidValue: new Prisma.Decimal(100),
        debitedValue: new Prisma.Decimal(0),
      },
    });
    tx.supplierBillHeader.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.reverse(user, 'pay-1', { reason: 'Duplicate entry' });

    expect(result.status).toBe(SupplierBillStatus.ISSUED);
    expect(result.paidValue).toBe('0');
    // The payment is kept and marked reversed, never deleted.
    expect(tx.supplierPayment.delete).not.toHaveBeenCalled();
    expect(tx.supplierPayment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay-1', reversedAt: null },
      data: expect.objectContaining({ reversedAt: expect.any(Date), reversedById: 'user-1', reversalReason: 'Duplicate entry' }),
    });
  });

  it('refuses to reverse a payment that is already reversed', async () => {
    const { service, tx } = setup();
    tx.supplierPayment.findUnique.mockResolvedValue({
      id: 'pay-1',
      shopId: 'shop-1',
      amount: new Prisma.Decimal(100),
      reversedAt: new Date(),
      supplierBill: { id: 'bill-1', status: SupplierBillStatus.ISSUED, totalValue: new Prisma.Decimal(100), paidValue: new Prisma.Decimal(0), debitedValue: new Prisma.Decimal(0) },
    });
    await expect(service.reverse(user, 'pay-1')).rejects.toThrow(ConflictException);
    expect(tx.supplierBillHeader.updateMany).not.toHaveBeenCalled();
  });

  it('fails a concurrent second reversal instead of reducing the bill twice', async () => {
    const { service, tx } = setup();
    tx.supplierPayment.findUnique.mockResolvedValue({
      id: 'pay-1',
      shopId: 'shop-1',
      amount: new Prisma.Decimal(100),
      reversedAt: null,
      supplierBill: { id: 'bill-1', status: SupplierBillStatus.PAID, totalValue: new Prisma.Decimal(100), paidValue: new Prisma.Decimal(100), debitedValue: new Prisma.Decimal(0) },
    });
    tx.supplierBillHeader.updateMany.mockResolvedValue({ count: 1 });
    tx.supplierPayment.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.reverse(user, 'pay-1')).rejects.toThrow(ConflictException);
  });

  it('returns conflict when bill paidValue changed concurrently', async () => {
    const { service, tx } = setup();
    tx.supplierPayment.findUnique.mockResolvedValue({
      id: 'pay-1',
      shopId: 'shop-1',
      amount: new Prisma.Decimal(50),
      supplierBill: {
        id: 'bill-1',
        status: SupplierBillStatus.PARTIALLY_PAID,
        totalValue: new Prisma.Decimal(100),
        paidValue: new Prisma.Decimal(50),
        debitedValue: new Prisma.Decimal(0),
      },
    });
    tx.supplierBillHeader.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.reverse(user, 'pay-1')).rejects.toThrow(ConflictException);
  });
});
