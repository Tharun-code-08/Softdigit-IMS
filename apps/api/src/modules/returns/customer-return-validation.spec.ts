import { BadRequestException } from '@nestjs/common';
import { Prisma, RoleName, SalesOrderStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { ReturnsService } from './returns.service';
import { billingPortStub } from '../../common/ledger-port/billing-port.testing';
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
  const customerReturn = { create: jest.fn().mockResolvedValue({ id: 'r1', returnNumber: 'CRT-1', customerId: 'c1', totalValue: new Prisma.Decimal(10) }) };
  const prisma = {
    customerReturn,
    // The order is held while the return is checked and saved.
    $queryRaw: jest.fn().mockResolvedValue([]),
    customer: { findUnique: jest.fn().mockResolvedValue({ shopId: 'shop-1' }) },
    // An undated return is dated today in its shop's calendar: no settings found, so India's.
    shop: { findUnique: jest.fn().mockResolvedValue(null) },
    // No bill for the order, unless a test gives it some.
    invoiceHeader: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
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
      // Earlier returns of a named bill.
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn(async (fn: (t: unknown) => unknown): Promise<unknown> => fn(prisma)),
  } as any;
  // The checks and the save run in one transaction, on the same client.
  const tx = { customerReturn };
  const numbers = { nextConfiguredNumber: jest.fn().mockResolvedValue('CRT-1') } as any;
  const audit = { logTenant: jest.fn() } as any;
  const billing = billingPortStub();
  const service = new ReturnsService(prisma, {} as any, {} as any, numbers, audit, { get: jest.fn() } as any, {} as any, {} as any, {} as any, {} as any, ledgerPortStub() as never, billing as never);
  return { service, prisma, tx, billing };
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

  it('takes a return without a bill only from somebody who may', async () => {
    const { service, tx } = build();
    const noSale = { shopId: 'shop-1', customerId: 'c1', items: [{ productId: 'p1', quantity: 1, unitPrice: 50 }] } as any;
    await expect(service.createCustomerReturn(user, noSale)).rejects.toThrow('without a bill');
    expect(tx.customerReturn.create).not.toHaveBeenCalled();
  });

  it('rejects a customer from another shop', async () => {
    const { service, prisma } = build();
    prisma.customer.findUnique.mockResolvedValue({ shopId: 'shop-2' });
    await expect(service.createCustomerReturn(user, dto(1))).rejects.toThrow('Customer must belong');
  });

  describe('against a bill with the product on lines at different prices', () => {
    const D = (value: number) => new Prisma.Decimal(value);
    const line = (lineNo: number, quantity: number, price: number) => ({
      lineNo, productId: 'p1', isService: false, description: 'Widget', uom: 'NOS', quantity: D(quantity), netUnitPrice: D(price),
      cgstRate: D(9), sgstRate: D(9), igstRate: D(0), cessRate: D(0), cessPerUnit: D(0), cessAmount: D(0),
    });
    // One unit at 1000 and ten at 100: 2000 before GST.
    const bill = { id: 'inv-1', shopId: 'shop-1', customerId: 'c1', salesOrderId: null, supplyType: 'INTRA_STATE', pricesIncludeTax: false, refusal: null, credited: [], openBalance: D(0), lines: [line(1, 1, 1000), line(2, 10, 100)] };
    const onBill = () => {
      const built = build();
      built.billing.billForReturn.mockResolvedValue(bill as never);
      return built;
    };
    const ask = (...items: Array<{ quantity: number; unitPrice: number; billLineNo?: number; serialNumbers?: string[] }>) =>
      ({ shopId: 'shop-1', customerId: 'c1', invoiceId: 'inv-1', items: items.map((item) => ({ productId: 'p1', ...item })) }) as any;
    const saved = (tx: { customerReturn: { create: jest.Mock } }) => {
      const data = tx.customerReturn.create.mock.calls[0][0].data;
      const lines = data.items.create.map((item: { billLineNo: number; quantity: Prisma.Decimal; unitPrice: Prisma.Decimal }) => [item.billLineNo, Number(item.quantity), Number(item.unitPrice)]);
      return { lines, total: Number(data.totalValue), items: data.items.create };
    };

    it('credits no line for more than it was billed', async () => {
      const { service, tx } = onBill();
      await service.createCustomerReturn(user, ask({ quantity: 11, unitPrice: 1000 }));
      expect(saved(tx)).toMatchObject({ lines: [[1, 1, 1000], [2, 10, 100]], total: 2360 });
    });

    it.each<[number, number, number[][]]>([
      [1, 1000, [[1, 1, 1000]]],
      [1, 100, [[2, 1, 100]]],
      [1, 90, [[2, 1, 90]]],
      [11, 100, [[2, 10, 100], [1, 1, 100]]],
    ])('takes %i at %i from the cheapest line that covers the price', async (quantity, unitPrice, lines) => {
      const { service, tx } = onBill();
      await service.createCustomerReturn(user, ask({ quantity, unitPrice }));
      expect(saved(tx).lines).toEqual(lines);
    });

    it('goes round what a named line of the same request takes, and shares the serial numbers out', async () => {
      const { service, tx } = onBill();
      await service.createCustomerReturn(user, ask({ quantity: 2, unitPrice: 1000, serialNumbers: ['a', 'b'] }));
      expect(saved(tx).items.map((item: { serialNumbers: string[] }) => item.serialNumbers)).toEqual([['a'], ['b']]);
      tx.customerReturn.create.mockClear();
      await service.createCustomerReturn(user, ask({ quantity: 2, unitPrice: 1000 }, { quantity: 1, unitPrice: 1000, billLineNo: 1 }));
      expect(saved(tx).lines).toEqual([[2, 2, 100], [1, 1, 1000]]);
    });

    it.each<[number[][], number[][]]>([
      [[[10, 90], [1, 1000]], [[2, 10, 90], [1, 1, 1000]]],
      [[[1, 500], [1, 1000]], [[2, 1, 100], [1, 1, 1000]]],
    ])('lets the rows asked at a higher price take their lines first: %j', async (asked, lines) => {
      const { service, tx } = onBill();
      await service.createCustomerReturn(user, ask(...asked.map(([quantity, unitPrice]) => ({ quantity: quantity!, unitPrice: unitPrice! }))));
      expect(saved(tx).lines).toEqual(lines);
    });

    type Note = { productId: string | null; description: string; value: number; cess?: number };
    const noted = (notes: Note[]) => notes.map(({ productId, description, value, cess }) => ({ productId, description, value: D(value), cessAmount: D(cess ?? 0) }));
    const credited = (...notes: Note[]) => {
      const built = onBill();
      built.billing.billForReturn.mockResolvedValue({ ...bill, credited: noted(notes) } as never);
      return built;
    };
    /** An earlier return of one line, as it is read back. */
    const back = (billLineNo: number, quantity: number, value: number, status = 'POSTED', productId = 'p1') => ({
      productId, billLineNo, quantity: D(quantity), taxableValue: D(value), lineValue: D(value * 1.18), cessAmount: D(0), header: { status },
    });

    it('takes every unit back after a credit note, shared over the product’s lines by what each was billed at', async () => {
      const { service, tx } = credited({ productId: 'p1', description: 'Widget', value: 500 });
      await expect(service.createCustomerReturn(user, ask({ quantity: 1, unitPrice: 1000, billLineNo: 1 }))).rejects.toThrow('after the credit notes');
      await service.createCustomerReturn(user, ask({ quantity: 1, unitPrice: 750, billLineNo: 1 }, { quantity: 10, unitPrice: 75, billLineNo: 2 }));
      // 2000 billed and 500 credited: 1500 comes back, with GST.
      expect(saved(tx)).toMatchObject({ lines: [[1, 1, 750], [2, 10, 75]], total: 1770 });
    });

    it('does not lose a note on a line that has already come back', async () => {
      const { service, tx, prisma } = credited({ productId: 'p1', description: 'Widget', value: 500 });
      prisma.customerReturnItem.findMany.mockResolvedValue([back(1, 1, 1000)]);
      // 2000 billed, 1000 back and 500 on the note: 500 for the ten still out.
      await service.createCustomerReturn(user, ask({ quantity: 10, unitPrice: 50, billLineNo: 2 }));
      expect(saved(tx)).toMatchObject({ lines: [[2, 10, 50]], total: 590 });
    });

    it('does not lose a free-text note on a line that has already come back', async () => {
      const { service, tx, billing, prisma } = onBill();
      const lines = [line(1, 1, 1000), { ...line(2, 1, 1000), productId: 'p2', description: 'Gadget' }];
      billing.billForReturn.mockResolvedValue({ ...bill, lines, credited: noted([{ productId: null, description: 'Goodwill', value: 200 }]) } as never);
      prisma.customerReturnItem.findMany.mockResolvedValue([back(1, 1, 1000)]);
      await service.createCustomerReturn(user, { shopId: 'shop-1', customerId: 'c1', invoiceId: 'inv-1', items: [{ productId: 'p2', quantity: 1, billLineNo: 2 }] } as any);
      expect(saved(tx)).toMatchObject({ lines: [[2, 1, 800]], total: 944 });
    });

    it.each([1, 2])('credits the same for five of a product’s ten units, whichever line %i is named', async (billLineNo) => {
      const { service, tx, billing } = onBill();
      billing.billForReturn.mockResolvedValue({ ...bill, lines: [line(1, 5, 100), line(2, 5, 100)], credited: noted([{ productId: 'p1', description: 'Widget', value: 500 }]) } as never);
      await service.createCustomerReturn(user, ask({ quantity: 5, unitPrice: 50, billLineNo }));
      expect(saved(tx).total).toBe(295);
    });

    it('prices a return from the posted returns: a draft only holds its units', async () => {
      const { service, tx, billing, prisma } = onBill();
      billing.billForReturn.mockResolvedValue({ ...bill, lines: [line(1, 10, 100)], credited: noted([{ productId: 'p1', description: 'Widget', value: 500 }]) } as never);
      prisma.customerReturnItem.findMany.mockResolvedValue([back(1, 5, 250, 'DRAFT')]);
      await expect(service.createCustomerReturn(user, ask({ quantity: 6, unitPrice: 50, billLineNo: 1 }))).rejects.toThrow('exceeds');
      await service.createCustomerReturn(user, ask({ quantity: 5, unitPrice: 50, billLineNo: 1 }));
      expect(saved(tx)).toMatchObject({ lines: [[1, 5, 50]], total: 295 });
    });

    // Ten units at 100 with 18% GST and 10 cess a unit: 1280. A note for 300 may or may not have reversed cess.
    it.each<[string, number, number, number]>([
      ['reversed all the cess with it', 100, 70, 826],
      ['reversed no cess', 0, 70, 926],
    ])('reverses what is left of the cess when the note %s', async (_how, cess, price, total) => {
      const { service, tx, billing } = onBill();
      const lines = [{ ...line(1, 10, 100), cessPerUnit: D(10), cessAmount: D(100) }];
      billing.billForReturn.mockResolvedValue({ ...bill, lines, credited: noted([{ productId: 'p1', description: 'Widget', value: 300, cess }]) } as never);
      await service.createCustomerReturn(user, { shopId: 'shop-1', customerId: 'c1', invoiceId: 'inv-1', items: [{ productId: 'p1', quantity: 10, billLineNo: 1 }] } as any);
      expect(saved(tx)).toMatchObject({ lines: [[1, 10, price]], total });
    });

    it('keeps the cess on a bill whose prices include the tax', async () => {
      const { service, tx, billing } = onBill();
      const lines = [{ ...line(1, 10, 128), cessPerUnit: D(10), cessAmount: D(100) }];
      // A note of 354 with no cess on a bill of 1280.
      billing.billForReturn.mockResolvedValue({ ...bill, pricesIncludeTax: true, lines, credited: noted([{ productId: 'p1', description: 'Widget', value: 354 }]) } as never);
      await service.createCustomerReturn(user, { shopId: 'shop-1', customerId: 'c1', invoiceId: 'inv-1', items: [{ productId: 'p1', quantity: 10, billLineNo: 1 }] } as any);
      expect(saved(tx).total).toBe(926);
      expect(Number(saved(tx).items[0].cessAmount)).toBe(100);
    });

    it('shares a free-text credit that answers to no line over all of them', async () => {
      // 2000 billed and 200 credited: nine tenths of every price is left.
      const { service, tx } = credited({ productId: null, description: 'Goodwill', value: 200 });
      await service.createCustomerReturn(user, ask({ quantity: 1, unitPrice: 900, billLineNo: 1 }, { quantity: 10, unitPrice: 90, billLineNo: 2 }));
      expect(saved(tx)).toMatchObject({ lines: [[1, 1, 900], [2, 10, 90]], total: 2124 });
    });

    it('takes the cess charged per unit down with the price', async () => {
      const { service, tx, billing } = onBill();
      const lines = [{ ...line(1, 2, 100), cessPerUnit: D(10), cessAmount: D(20) }];
      billing.billForReturn.mockResolvedValue({ ...bill, lines, credited: noted([{ productId: 'p1', description: 'Widget', value: 100, cess: 10 }]) } as never);
      await service.createCustomerReturn(user, ask({ quantity: 2, unitPrice: 50, billLineNo: 1 }));
      // Half was credited: half of 200 + 36 GST + 20 cess is left.
      expect(saved(tx)).toMatchObject({ lines: [[1, 2, 50]], total: 128 });
    });

    it.each([1, null])('credits only what neither a note nor an earlier return already has (earlier return on line %s)', async (billLineNo) => {
      const { service, tx, billing, prisma } = onBill();
      billing.billForReturn.mockResolvedValue({ ...bill, lines: [line(1, 10, 100)], credited: noted([{ productId: 'p1', description: 'Widget', value: 300 }]) } as never);
      prisma.customerReturnItem.findMany.mockResolvedValue([{ productId: 'p1', billLineNo, quantity: D(4), taxableValue: D(400), lineValue: D(472) }]);
      // 1000 billed, 300 on the note and 400 already back: 300 for the six still out.
      await service.createCustomerReturn(user, ask({ quantity: 6, unitPrice: 50, billLineNo: 1 }));
      expect(saved(tx)).toMatchObject({ lines: [[1, 6, 50]], total: 354 });
    });

    // p1 billed with 12% cess (120 on ten), and a second product that the note is on.
    it('gives back no more cess a unit than it was charged, after a return at a reduced price', async () => {
      const { service, tx, billing, prisma } = onBill();
      const lines = [{ ...line(1, 10, 100), cessRate: D(12), cessAmount: D(120) }, { ...line(2, 1, 50), productId: 'p2', description: 'Gadget' }];
      billing.billForReturn.mockResolvedValue({ ...bill, lines, credited: noted([{ productId: 'p2', description: 'Gadget', value: 10 }]) } as never);
      prisma.customerReturnItem.findMany.mockResolvedValue([{ ...back(1, 5, 250), cessAmount: D(30) }]);
      await service.createCustomerReturn(user, { shopId: 'shop-1', customerId: 'c1', invoiceId: 'inv-1', items: [{ productId: 'p1', quantity: 5, billLineNo: 1 }] } as any);
      expect(saved(tx)).toMatchObject({ lines: [[1, 5, 100]], total: 650 });
      expect(Number(saved(tx).items[0].cessAmount)).toBe(60);
    });

    describe('and an earlier return that named no line', () => {
      // The dear unit is on the second line.
      const dearSecond = (earlier: unknown[]) => {
        const built = onBill();
        built.billing.billForReturn.mockResolvedValue({ ...bill, lines: [line(1, 10, 100), line(2, 1, 1000)] } as never);
        built.prisma.customerReturnItem.findMany.mockResolvedValue(earlier);
        return built;
      };
      const noLine = { ...back(1, 1, 1000), billLineNo: null };

      it('counts it on the line its price says, so that line is not credited again', async () => {
        const { service, tx } = dearSecond([noLine]);
        await expect(service.createCustomerReturn(user, ask({ quantity: 1, unitPrice: 1000, billLineNo: 2 }))).rejects.toThrow('exceeds');
        await service.createCustomerReturn(user, ask({ quantity: 10, unitPrice: 100, billLineNo: 1 }));
        expect(saved(tx)).toMatchObject({ lines: [[1, 10, 100]], total: 1180 });
      });

      it('credits nothing more once the whole of the bill has been given back, with no note on it', async () => {
        const { service, tx } = dearSecond([back(2, 1, 1000), noLine]);
        await expect(service.createCustomerReturn(user, ask({ quantity: 9, unitPrice: 100, billLineNo: 1 }))).rejects.toThrow('net price');
        expect(tx.customerReturn.create).not.toHaveBeenCalled();
      });
    });

    it('refuses more than the lines hold, and a price above every one of them', async () => {
      const { service, tx } = onBill();
      await expect(service.createCustomerReturn(user, ask({ quantity: 12, unitPrice: 1000 }))).rejects.toThrow('exceeds');
      await expect(service.createCustomerReturn(user, ask({ quantity: 1, unitPrice: 1001 }))).rejects.toThrow('net price');
      expect(tx.customerReturn.create).not.toHaveBeenCalled();
    });
  });

  it('does not credit again what a note on the order’s bill already has, when a return names only the order', async () => {
    const { service, tx, prisma, billing } = build({ soQty: 10 });
    const D = (value: number) => new Prisma.Decimal(value);
    prisma.invoiceHeader.findMany.mockResolvedValue([{ id: 'inv-1' }]);
    billing.billForReturn.mockResolvedValue({
      // A second product on the bill: its value makes no room for the one the note is on.
      lines: [
        { productId: 'p1', quantity: D(10), netUnitPrice: D(100), cessAmount: D(0) },
        { productId: 'p2', quantity: D(1), netUnitPrice: D(500), cessAmount: D(0) },
      ],
      credited: [{ productId: 'p1', description: 'Widget', value: D(500), cessAmount: D(0) }],
    } as never);
    await expect(service.createCustomerReturn(user, dto(10))).rejects.toThrow('after their credit notes');
    expect(tx.customerReturn.create).not.toHaveBeenCalled();
    await service.createCustomerReturn(user, dto(5));
    expect(tx.customerReturn.create).toHaveBeenCalled();
  });

  it('keeps back what is still owed on the order’s bill when a return names only the order', async () => {
    const { service } = build();
    const D = (value: number) => new Prisma.Decimal(value);
    const db = {
      invoiceHeader: { findMany: jest.fn().mockResolvedValue([{ id: 'inv-1', status: 'PARTIALLY_PAID', totalValue: D(1000), paidValue: D(600), creditedValue: D(0) }]) },
      customerRefund: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }) },
    };
    const refundable = (service as unknown as { refundable: (...args: unknown[]) => Promise<Prisma.Decimal> }).refundable.bind(service);
    // 500 returned, 400 still owed: 100 of the money paid can go back.
    await expect(refundable(db, { status: 'POSTED', invoiceId: null, salesOrderId: 'so-1' }, { amount: D(500), appliedAmt: D(0) }).then(Number)).resolves.toBe(100);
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
      const manager = { ...user, permissions: ['returns:no_bill'] };
      await service.createCustomerReturn(manager, { shopId: 'shop-1', customerId: 'c1', items: [{ productId: 'p1', quantity: 2, unitPrice: 50 }] } as any);
      expect(prisma.salesOrderHeader.findUnique).not.toHaveBeenCalled();
      const [line] = created(tx).items.create;
      expect([Number(line.cgstAmount), Number(line.sgstAmount), Number(line.igstAmount), Number(line.lineValue)]).toEqual([0, 0, 0, 100]);
    });
  });
});
