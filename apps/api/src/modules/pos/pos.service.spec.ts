import { PosService } from './pos.service';
import type { PosSaleFact } from '../../common/ledger-port/billing-port';
import { billingPortStub } from '../../common/ledger-port/billing-port.testing';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';
import { pricingOff } from '../pricing/line-pricing.testing';
import { Prisma } from '@prisma/client';
import { withBatchedBalances } from '../stock/batched-reads.testing';

describe('PosService', () => {
  const user = { id: 'u1', email: 'cashier@example.com', role: 'STAFF', shopId: 'shop1', companyId: 'company1', tenantShopIds: ['shop1'], permissions: ['shop:write'] } as any;

  function setup() {
    const tx: any = {
      idempotencyKey: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      shop: {
        findUnique: jest.fn().mockResolvedValue({ id: 'shop1', shopNumber: 'S-01', companyId: 'company1', taxId: null, costingMethod: 'AVERAGE' }),
        findFirst: jest.fn().mockResolvedValue({ id: 'shop1', taxId: null, gstRegistration: null }),
      },
      taxRule: { findMany: jest.fn().mockResolvedValue([]) },
      gstRegistration: { findFirst: jest.fn().mockResolvedValue(null) },
      tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ accountingCurrency: 'INR' }) },
      customer: {
        upsert: jest.fn().mockResolvedValue({ id: 'walkin', shopId: 'shop1', customerCode: 'WALK-IN', customerName: 'Walk-in customer', taxId: null, isActive: true }),
        findUnique: jest.fn().mockResolvedValue({ id: 'c2', shopId: 'shop1', customerCode: 'C-0002', customerName: 'Meena Stores', taxId: null, isActive: true, salesPersonId: null }),
      },
      product: {
        findMany: jest.fn().mockImplementation(async ({ where }: any) => [{ id: 'p1', productCode: 'SKU-1', description: 'Product', uom: 'UNIT', sellingPrice: 100, gstRate: 18, hsnCode: null, companyId: 'company1' }].filter((p) => where.id.in.includes(p.id))),
        // The shop's service placeholder: made on its first service sale.
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'svc', productCode: data.productCode, description: data.description, uom: data.uom, sellingPrice: 0, gstRate: null, hsnCode: null, companyId: data.companyId, isSerialised: false })),
      },
      productPlant: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
      // Prices exclusive of GST here (the MRP basis is covered by its own tests).
      companySetting: { findUnique: jest.fn().mockResolvedValue({ value: 'false' }) },
      hsnCode: { findMany: jest.fn().mockResolvedValue([]) },
      salesOrderHeader: { create: jest.fn().mockResolvedValue({ id: 'so1', soNumber: 'SO-1' }) },
      salesOrderItem: { create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: `line${tx.salesOrderItem.create.mock.calls.length}`, ...data })) },
    };
    // No business template: the standard till (the Guest house one is switched on per test).
    const prisma: any = { $transaction: jest.fn((work: any) => work(tx)), product: { findMany: jest.fn().mockResolvedValue([]) }, companySetting: { findUnique: jest.fn().mockResolvedValue(null) } };
    const stock: any = withBatchedBalances({ resolveBalance: jest.fn().mockResolvedValue(new Prisma.Decimal(10)), postMovementOnce: jest.fn() });
    const valuation: any = { postOutflow: jest.fn().mockResolvedValue({ movement: { id: 'm1', value: new Prisma.Decimal(50) }, totalCost: new Prisma.Decimal(50), unitCost: new Prisma.Decimal(50), replayed: false }) };
    const numbers: any = { nextConfiguredShopScopedNumber: jest.fn().mockResolvedValue('SO-1'), nextConfiguredNumber: jest.fn().mockResolvedValue('RCPT-N').mockResolvedValueOnce('INV-1').mockResolvedValueOnce('RCPT-1') };
    const audit: any = { logTenant: jest.fn() };
    const subscriptions: any = { assertFeatureForShop: jest.fn() };
    // The books create the bill and the receipts: the stub hands back the rows the till passes on to its response.
    const billing = billingPortStub();
    billing.issuePosSale.mockImplementation(async (_tx, fact) => ({
      invoice: { id: 'inv1', invoiceNumber: fact.invoiceNumber, totalValue: fact.totalValue, paidValue: fact.totalValue } as never,
      payments: fact.payments.map((payment, i) => ({ id: `pay${i + 1}`, ...payment }) as never),
    }));
    return { service: new PosService(prisma, stock, valuation, numbers, audit, subscriptions, pricingOff, { forSale: jest.fn().mockResolvedValue(null) } as never, { openShiftFor: jest.fn().mockResolvedValue(null) } as never, ledgerPortStub() as never, billing as never), tx, prisma, stock, valuation, audit, billing };
  }

  /** The facts the sale handed the books. */
  const saleFact = (billing: ReturnType<typeof billingPortStub>): PosSaleFact => billing.issuePosSale.mock.calls[0][1];

  it('creates a GST sale, one stock issue, invoice and payment atomically', async () => {
    const { service, prisma, valuation, tx, billing } = setup();
    const result = await service.completeSale(user, { shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }], payments: [{ method: 'cash', amount: 118 }], idempotencyKey: 'sale-1' } as any);
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(tx.salesOrderHeader.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ totalValue: expect.anything(), status: 'FULFILLED' }) }));
    expect(valuation.postOutflow).toHaveBeenCalledTimes(1);
    // Order, invoice and receipt carry the tenant's base currency.
    expect(tx.tenantRegionalSettings.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company1' } }));
    expect(tx.salesOrderHeader.create.mock.calls[0][0].data.currency).toBe('INR');
    // The bill and the receipt are created in the sale's own transaction, in the same currency.
    expect(billing.issuePosSale).toHaveBeenCalledTimes(1);
    expect(billing.issuePosSale.mock.calls[0][0]).toBe(tx);
    expect(saleFact(billing)).toEqual(expect.objectContaining({ currency: 'INR', companyId: 'company1', shopId: 'shop1', userId: 'u1', salesOrderId: 'so1', invoiceNumber: 'INV-1', saleDate: expect.any(Date) }));
    expect(saleFact(billing).payments).toEqual([expect.objectContaining({ receiptNumber: 'RCPT-1', method: 'CASH', reference: null })]);
    expect(saleFact(billing).payments[0].amount.toString()).toBe('118');
    expect(valuation.postOutflow).toHaveBeenCalledWith(tx, expect.objectContaining({ type: 'GOODS_ISSUE', qty: expect.anything(), sourceType: 'POS_SALE', sourceLineId: 'line1', idempotencyKey: 'pos:so1:line1' }));
    expect(valuation.postOutflow.mock.calls[0][1]).not.toHaveProperty('unitRate');
    expect(result.invoice.invoiceNumber).toBe('INV-1');
  });

  it('issues stock once per sale line when a product repeats on two lines', async () => {
    const { service, valuation, tx } = setup();
    await service.completeSale(user, { shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }, { productId: 'p1', quantity: 2 }], payments: [{ method: 'cash', amount: 354 }] } as any);
    expect(tx.salesOrderItem.create).toHaveBeenCalledTimes(2);
    const keys = valuation.postOutflow.mock.calls.map((call: any[]) => call[1].idempotencyKey);
    expect(keys).toEqual(['pos:so1:line1', 'pos:so1:line2']);
    expect(valuation.postOutflow.mock.calls.map((call: any[]) => call[1].qty.toString())).toEqual(['1', '2']);
  });

  it('checks stock against the combined quantity of lines that repeat a product', async () => {
    const { service, stock, tx } = setup();
    stock.resolveBalance.mockResolvedValue(new Prisma.Decimal(2));
    await expect(service.completeSale(user, { shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }, { productId: 'p1', quantity: 2 }], payments: [{ method: 'cash', amount: 354 }] } as any)).rejects.toThrow('Insufficient stock');
    expect(tx.salesOrderHeader.create).not.toHaveBeenCalled();
  });

  it('rejects a payment total that does not match the server-calculated total', async () => {
    const { service, tx } = setup();
    await expect(service.completeSale(user, { shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }], payments: [{ method: 'cash', amount: 1 }] } as any)).rejects.toThrow('Payment total must equal invoice total');
    expect(tx.salesOrderHeader.create).not.toHaveBeenCalled();
  });

  describe('walk-in buyers', () => {
    const sale = (extra: Record<string, unknown>) => ({ shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }], payments: [{ method: 'cash', amount: 118 }], ...extra }) as any;

    it("keeps a walk-in buyer's name and mobile number on the invoice", async () => {
      const { service, tx, billing } = setup();
      await service.completeSale(user, sale({ walkIn: true, walkInName: '  Ravi   Kumar ', walkInPhone: '+91 98765-43210' }));
      expect(tx.customer.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { shopId_customerCode: { shopId: 'shop1', customerCode: 'WALK-IN' } } }));
      expect(saleFact(billing)).toEqual(expect.objectContaining({ customer: expect.objectContaining({ id: 'walkin' }), walkInName: 'Ravi Kumar', walkInPhone: '+919876543210' }));
    });

    it('sells to the walk-in customer even when the till has another default customer', async () => {
      const { service, tx, billing } = setup();
      (service as any).profiles = { forSale: jest.fn().mockResolvedValue({ id: 'till1', paymentMethods: [], defaultCustomerId: 'c2', priceListId: null, requiresShift: false }) };
      await service.completeSale(user, sale({ walkIn: true, walkInName: 'Ravi' }));
      expect(tx.customer.findUnique).not.toHaveBeenCalled();
      expect(saleFact(billing)).toEqual(expect.objectContaining({ customer: expect.objectContaining({ id: 'walkin' }), walkInName: 'Ravi', walkInPhone: null }));
    });

    it("asks for the walk-in buyer's name on a sale", async () => {
      const { service, prisma } = setup();
      await expect(service.completeSale(user, sale({ walkIn: true, walkInName: '   ', walkInPhone: '9876543210' }))).rejects.toThrow("walk-in customer's name");
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("takes a walk-in sale with no buyer's name on the Guest house template", async () => {
      const { service, billing, prisma } = setup();
      prisma.companySetting.findUnique.mockResolvedValue({ value: 'guest-house' });
      await service.completeSale(user, sale({ walkIn: true, walkInName: '   ', walkInPhone: '9876543210' }));
      expect(saleFact(billing)).toEqual(expect.objectContaining({ customer: expect.objectContaining({ id: 'walkin' }), walkInName: null, walkInPhone: '9876543210' }));
    });

    it("still checks a walk-in buyer's mobile number when one is given", async () => {
      const { service, prisma } = setup();
      await expect(service.completeSale(user, sale({ walkIn: true, walkInName: 'Ravi', walkInPhone: '12' }))).rejects.toThrow('7 to 15 digits');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("refuses a buyer's name on a sale to a named customer, and walkIn with a customer", async () => {
      const { service, billing } = setup();
      await expect(service.completeSale(user, sale({ customerId: 'c2', walkInName: 'Ravi' }))).rejects.toThrow('only kept for the walk-in customer');
      expect(billing.issuePosSale).not.toHaveBeenCalled();
      await expect(service.completeSale(user, sale({ walkIn: true, customerId: 'c2', walkInName: 'Ravi' }))).rejects.toThrow('leave customerId out');
    });

    it('still takes a sale from an older till that names no one (no walkIn flag)', async () => {
      const { service, billing } = setup();
      await service.completeSale(user, sale({}));
      expect(saleFact(billing)).toEqual(expect.objectContaining({ customer: expect.objectContaining({ id: 'walkin' }), walkInName: null, walkInPhone: null }));
    });
  });

  it('does not sell more than available stock', async () => {
    const { service, stock, tx } = setup();
    stock.resolveBalance.mockResolvedValue(new Prisma.Decimal(0));
    await expect(service.completeSale(user, { shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }], payments: [{ method: 'cash', amount: 118 }] } as any)).rejects.toThrow('Insufficient stock');
    expect(tx.salesOrderHeader.create).not.toHaveBeenCalled();
  });

  it('sells a service line as typed: no stock, its own text, SAC and GST on the invoice lines', async () => {
    const { service, stock, valuation, tx, billing } = setup();
    // 1 × 100 + 18% = 118 for the product; 2 × 250 + 18% = 590 for the fitting.
    await service.completeSale(user, { shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }, { service: { description: ' Fitting charges ', unitPrice: 250, gstRate: 18, hsnCode: '998714', uom: 'hrs' }, quantity: 2 }], payments: [{ method: 'cash', amount: 708 }] } as any);
    expect(stock.resolveBalance).toHaveBeenCalledTimes(1);
    expect(stock.resolveBalance).toHaveBeenCalledWith(tx, 'shop1', 'p1');
    expect(valuation.postOutflow).toHaveBeenCalledTimes(1);
    // The order line sells against the shop's service placeholder.
    expect(tx.product.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ productCode: 'SVC-POS-S01', category: 'Service' }) }));
    expect(tx.salesOrderItem.create.mock.calls[1][0].data).toEqual(expect.objectContaining({ productId: 'svc', uom: 'HRS' }));
    const rows = saleFact(billing).serviceLines!;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(expect.objectContaining({ lineNo: 1, productId: 'p1', description: 'Product' }));
    expect(rows[1]).toEqual(expect.objectContaining({ lineNo: 2, productId: null, description: 'Fitting charges', hsnCode: '998714', uom: 'HRS' }));
    expect(String(rows[1].gstRate)).toBe('18');
    expect(String(rows[1].lineValue)).toBe('590');
  });

  it('sells a service on its own with nothing in stock, and writes no invoice lines for a product-only sale', async () => {
    const { service, stock, billing } = setup();
    stock.resolveBalance.mockResolvedValue(new Prisma.Decimal(0));
    await service.completeSale(user, { shopId: 'shop1', lines: [{ service: { description: 'Repair', unitPrice: 100 }, quantity: 1 }], payments: [{ method: 'cash', amount: 100 }] } as any);
    expect(stock.resolveBalance).not.toHaveBeenCalled();
    expect(saleFact(billing).serviceLines).toHaveLength(1);

    const second = setup();
    await second.service.completeSale(user, { shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }], payments: [{ method: 'cash', amount: 118 }] } as any);
    expect(saleFact(second.billing).serviceLines).toBeNull();
  });

  it('refuses a line that is neither a product nor a service, or a free service', async () => {
    const { service, tx } = setup();
    await expect(service.completeSale(user, { shopId: 'shop1', lines: [{ quantity: 1 }], payments: [{ method: 'cash', amount: 1 }] } as any)).rejects.toThrow('choose a product or enter a service');
    await expect(service.completeSale(user, { shopId: 'shop1', lines: [{ service: { description: 'X', unitPrice: 1 }, isFree: true, quantity: 1 }], payments: [{ method: 'cash', amount: 1 }] } as any)).rejects.toThrow('cannot be a free line');
    expect(tx.salesOrderHeader.create).not.toHaveBeenCalled();
  });
});
