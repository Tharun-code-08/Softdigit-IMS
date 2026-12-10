import { BadRequestException } from '@nestjs/common';
import { Prisma, RoleName, SalesOrderStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { ReturnsService } from './returns.service';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';

const user: RequestUser = {
  id: 'u1',
  email: 'u@example.com',
  role: RoleName.ADMIN,
  shopId: 'shop-1',
  companyId: 'co-1',
  tenantShopIds: ['shop-1'],
  permissions: [],
};

function build(
  overrides: { soQty?: number; returnedQty?: number; soPrice?: number; discount?: number; supply?: 'INTRA_STATE' | 'INTER_STATE'; gst?: number } = {},
) {
  const gst = overrides.gst ?? 0;
  const inter = overrides.supply === 'INTER_STATE';
  const tx = {
    customerReturn: { create: jest.fn().mockResolvedValue({ id: 'r1', returnNumber: 'CRT-1', customerId: 'c1', totalValue: new Prisma.Decimal(10) }) },
  };
  const prisma = {
    customer: { findUnique: jest.fn().mockResolvedValue({ shopId: 'shop-1' }) },
    // An undated return is dated today in its shop's calendar: no settings found, so India's.
    shop: { findUnique: jest.fn().mockResolvedValue(null) },
    invoiceHeader: { findUnique: jest.fn() },
    salesOrderHeader: {
      findUnique: jest.fn().mockResolvedValue({
        shopId: 'shop-1',
        customerId: 'c1',
        status: SalesOrderStatus.FULFILLED,
        gstSupplyType: overrides.supply ?? 'INTRA_STATE',
        items: [
          {
            productId: 'p1',
            quantity: new Prisma.Decimal(overrides.soQty ?? 5),
            unitPrice: new Prisma.Decimal(overrides.soPrice ?? 100),
            discountAmount: new Prisma.Decimal(overrides.discount ?? 0),
            cgstRate: new Prisma.Decimal(inter ? 0 : gst / 2),
            sgstRate: new Prisma.Decimal(inter ? 0 : gst / 2),
            igstRate: new Prisma.Decimal(inter ? gst : 0),
          },
        ],
      }),
    },
    customerReturnItem: {
      groupBy: jest
        .fn()
        .mockResolvedValue([{ productId: 'p1', _sum: { quantity: new Prisma.Decimal(overrides.returnedQty ?? 0) } }]),
    },
    $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
  } as any;
  const numbers = { nextConfiguredNumber: jest.fn().mockResolvedValue('CRT-1') } as any;
  const audit = { logTenant: jest.fn() } as any;
  const service = new ReturnsService(prisma, {} as any, {} as any, numbers, audit, { get: jest.fn() } as any, {} as any, {} as any, {} as any, {} as any, { emit: jest.fn() } as any, { post: jest.fn().mockResolvedValue(null) } as never, { requestInTx: jest.fn().mockResolvedValue(null), beforeVoid: jest.fn().mockResolvedValue(undefined) } as never, ledgerPortStub() as never);
  return { service, prisma, tx };
}

const dto = (quantity: number, unitPrice = 100) =>
  ({ shopId: 'shop-1', customerId: 'c1', salesOrderId: 'so-1', items: [{ productId: 'p1', quantity, unitPrice }] }) as any;

describe('customer return validation', () => {
  it('accepts a return within the unreturned quantity', async () => {
    const { service, tx } = build({ soQty: 5, returnedQty: 2 });
    await service.createCustomerReturn(user, dto(3));
    expect(tx.customerReturn.create).toHaveBeenCalled();
  });

  it('rejects returning more than was sold minus earlier returns', async () => {
    const { service } = build({ soQty: 5, returnedQty: 4 });
    await expect(service.createCustomerReturn(user, dto(2))).rejects.toThrow('exceeds');
  });

  it('rejects a product that was not on the order', async () => {
    const { service } = build();
    await expect(
      service.createCustomerReturn(user, { ...dto(1), items: [{ productId: 'other', quantity: 1, unitPrice: 1 }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a price above the sold price', async () => {
    const { service } = build({ soPrice: 100 });
    await expect(service.createCustomerReturn(user, dto(1, 150))).rejects.toThrow('price');
  });

  it('rejects a customer from another shop', async () => {
    const { service, prisma } = build();
    prisma.customer.findUnique.mockResolvedValue({ shopId: 'shop-2' });
    await expect(service.createCustomerReturn(user, dto(1))).rejects.toThrow('Customer must belong');
  });

  describe('GST on returns (RET-04)', () => {
    const created = (tx: { customerReturn: { create: jest.Mock } }) => tx.customerReturn.create.mock.calls[0][0].data;

    it('reverses intra-state GST at the sale rates: CGST + SGST, line value includes tax', async () => {
      const { service, tx } = build({ gst: 12 });
      await service.createCustomerReturn(user, dto(4, 100));
      const data = created(tx);
      const [line] = data.items.create;
      expect(Number(line.taxableValue)).toBe(400);
      expect(Number(line.cgstAmount)).toBe(24);
      expect(Number(line.sgstAmount)).toBe(24);
      expect(Number(line.igstAmount)).toBe(0);
      expect(Number(line.lineValue)).toBe(448);
      expect(Number(data.totalValue)).toBe(448);
    });

    it('reverses inter-state sales as IGST', async () => {
      const { service, tx } = build({ gst: 18, supply: 'INTER_STATE' });
      await service.createCustomerReturn(user, dto(1, 100));
      const [line] = created(tx).items.create;
      expect([Number(line.cgstAmount), Number(line.sgstAmount), Number(line.igstAmount)]).toEqual([0, 0, 18]);
      expect(Number(line.lineValue)).toBe(118);
    });

    it('rounds GST once per line, so CGST + SGST always equals the line tax', async () => {
      const { service, tx } = build({ gst: 5, soPrice: 33.33, soQty: 3 });
      await service.createCustomerReturn(user, dto(3, 33.33));
      const [line] = created(tx).items.create;
      // 3 x 33.33 = 99.99; 5% = 4.9995 -> 5.00, split 2.50 / 2.50
      expect(Number(line.taxableValue)).toBe(99.99);
      expect(Number(line.cgstAmount) + Number(line.sgstAmount)).toBe(5);
      expect(Number(line.lineValue)).toBe(104.99);
    });

    it('caps the return price at the net price after the line discount', async () => {
      // 5 sold at 100 with 50 off the line: 90 per unit before GST.
      const { service } = build({ soQty: 5, discount: 50 });
      await expect(service.createCustomerReturn(user, dto(1, 100))).rejects.toThrow('net price');
      const ok = build({ soQty: 5, discount: 50 });
      await ok.service.createCustomerReturn(user, dto(1, 90));
      expect(ok.tx.customerReturn.create).toHaveBeenCalled();
    });

    it('carries no GST on a return with no sale', async () => {
      const { service, tx, prisma } = build({ gst: 12 });
      await service.createCustomerReturn(user, { shopId: 'shop-1', customerId: 'c1', items: [{ productId: 'p1', quantity: 2, unitPrice: 50 }] } as any);
      expect(prisma.salesOrderHeader.findUnique).not.toHaveBeenCalled();
      const [line] = created(tx).items.create;
      expect([Number(line.cgstAmount), Number(line.sgstAmount), Number(line.igstAmount), Number(line.lineValue)]).toEqual([0, 0, 0, 100]);
    });
  });
});
