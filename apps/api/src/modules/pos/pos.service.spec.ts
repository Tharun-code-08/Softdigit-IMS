import { PosService } from './pos.service';
import { pricingOff } from '../pricing/line-pricing.testing';
import { Prisma } from '@prisma/client';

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
      customer: { upsert: jest.fn().mockResolvedValue({ id: 'walkin', shopId: 'shop1', customerName: 'Walk-in customer', taxId: null, isActive: true }) },
      product: {
        findMany: jest.fn().mockImplementation(async ({ where }: any) => [{ id: 'p1', productCode: 'SKU-1', description: 'Product', uom: 'UNIT', sellingPrice: 100, gstRate: 18, hsnCode: null, companyId: 'company1' }].filter((p) => where.id.in.includes(p.id))),
        // The shop's service placeholder: made on its first service sale.
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'svc', productCode: data.productCode, description: data.description, uom: data.uom, sellingPrice: 0, gstRate: null, hsnCode: null, companyId: data.companyId, isSerialised: false })),
      },
      productPlant: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
      invoiceItem: { createMany: jest.fn() },
      // Prices exclusive of GST here (the MRP basis is covered by its own tests).
      companySetting: { findUnique: jest.fn().mockResolvedValue({ value: 'false' }) },
      hsnCode: { findMany: jest.fn().mockResolvedValue([]) },
      salesOrderHeader: { create: jest.fn().mockResolvedValue({ id: 'so1', soNumber: 'SO-1' }) },
      salesOrderItem: { create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: `line${tx.salesOrderItem.create.mock.calls.length}`, ...data })) },
      invoiceHeader: { create: jest.fn().mockResolvedValue({ id: 'inv1', invoiceNumber: 'INV-1', totalValue: 118, paidValue: 118 }) },
      paymentReceipt: { create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'pay1', ...data })) },
    };
    const prisma: any = { $transaction: jest.fn((work: any) => work(tx)), product: { findMany: jest.fn().mockResolvedValue([]) } };
    const stock: any = { resolveBalance: jest.fn().mockResolvedValue(new Prisma.Decimal(10)), postMovementOnce: jest.fn() };
    const valuation: any = { postOutflow: jest.fn().mockResolvedValue({ movement: { id: 'm1', value: new Prisma.Decimal(50) }, totalCost: new Prisma.Decimal(50), unitCost: new Prisma.Decimal(50), replayed: false }) };
    const numbers: any = { nextConfiguredShopScopedNumber: jest.fn().mockResolvedValue('SO-1'), nextConfiguredNumber: jest.fn().mockResolvedValue('RCPT-N').mockResolvedValueOnce('INV-1').mockResolvedValueOnce('RCPT-1') };
    const audit: any = { logTenant: jest.fn() };
    const subscriptions: any = { assertFeatureForShop: jest.fn() };
    return { service: new PosService(prisma, stock, valuation, numbers, audit, subscriptions, { post: jest.fn().mockResolvedValue(null), cashOrBankAccount: jest.fn().mockResolvedValue(null) } as never, { requestInTx: jest.fn().mockResolvedValue(null), beforeVoid: jest.fn().mockResolvedValue(undefined) } as never, pricingOff, { forSale: jest.fn().mockResolvedValue(null) } as never, { openShiftFor: jest.fn().mockResolvedValue(null) } as never), tx, prisma, stock, valuation, audit };
  }

  it('creates a GST sale, one stock issue, invoice and payment atomically', async () => {
    const { service, prisma, valuation, tx } = setup();
    const result = await service.completeSale(user, { shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }], payments: [{ method: 'cash', amount: 118 }], idempotencyKey: 'sale-1' } as any);
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(tx.salesOrderHeader.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ totalValue: expect.anything(), status: 'FULFILLED' }) }));
    expect(valuation.postOutflow).toHaveBeenCalledTimes(1);
    // Order, invoice and receipt carry the tenant's base currency.
    expect(tx.tenantRegionalSettings.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company1' } }));
    expect(tx.salesOrderHeader.create.mock.calls[0][0].data.currency).toBe('INR');
    expect(tx.invoiceHeader.create.mock.calls[0][0].data.currency).toBe('INR');
    expect(tx.paymentReceipt.create.mock.calls[0][0].data.currency).toBe('INR');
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

  it('does not sell more than available stock', async () => {
    const { service, stock, tx } = setup();
    stock.resolveBalance.mockResolvedValue(new Prisma.Decimal(0));
    await expect(service.completeSale(user, { shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }], payments: [{ method: 'cash', amount: 118 }] } as any)).rejects.toThrow('Insufficient stock');
    expect(tx.salesOrderHeader.create).not.toHaveBeenCalled();
  });

  it('sells a service line as typed: no stock, its own text, SAC and GST on the invoice lines', async () => {
    const { service, stock, valuation, tx } = setup();
    // 1 × 100 + 18% = 118 for the product; 2 × 250 + 18% = 590 for the fitting.
    await service.completeSale(user, { shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }, { service: { description: ' Fitting charges ', unitPrice: 250, gstRate: 18, hsnCode: '998714', uom: 'hrs' }, quantity: 2 }], payments: [{ method: 'cash', amount: 708 }] } as any);
    expect(stock.resolveBalance).toHaveBeenCalledTimes(1);
    expect(stock.resolveBalance).toHaveBeenCalledWith(tx, 'shop1', 'p1');
    expect(valuation.postOutflow).toHaveBeenCalledTimes(1);
    // The order line sells against the shop's service placeholder.
    expect(tx.product.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ productCode: 'SVC-POS-S01', category: 'Service' }) }));
    expect(tx.salesOrderItem.create.mock.calls[1][0].data).toEqual(expect.objectContaining({ productId: 'svc', uom: 'HRS' }));
    const rows = tx.invoiceItem.createMany.mock.calls[0][0].data;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(expect.objectContaining({ lineNo: 1, productId: 'p1', description: 'Product' }));
    expect(rows[1]).toEqual(expect.objectContaining({ lineNo: 2, productId: null, description: 'Fitting charges', hsnCode: '998714', uom: 'HRS' }));
    expect(rows[1].gstRate.toString()).toBe('18');
    expect(rows[1].lineValue.toString()).toBe('590');
  });

  it('sells a service on its own with nothing in stock, and writes no invoice lines for a product-only sale', async () => {
    const { service, stock, tx } = setup();
    stock.resolveBalance.mockResolvedValue(new Prisma.Decimal(0));
    await service.completeSale(user, { shopId: 'shop1', lines: [{ service: { description: 'Repair', unitPrice: 100 }, quantity: 1 }], payments: [{ method: 'cash', amount: 100 }] } as any);
    expect(stock.resolveBalance).not.toHaveBeenCalled();
    expect(tx.invoiceItem.createMany).toHaveBeenCalledTimes(1);

    const second = setup();
    await second.service.completeSale(user, { shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }], payments: [{ method: 'cash', amount: 118 }] } as any);
    expect(second.tx.invoiceItem.createMany).not.toHaveBeenCalled();
  });

  it('refuses a line that is neither a product nor a service, or a free service', async () => {
    const { service, tx } = setup();
    await expect(service.completeSale(user, { shopId: 'shop1', lines: [{ quantity: 1 }], payments: [{ method: 'cash', amount: 1 }] } as any)).rejects.toThrow('choose a product or enter a service');
    await expect(service.completeSale(user, { shopId: 'shop1', lines: [{ service: { description: 'X', unitPrice: 1 }, isFree: true, quantity: 1 }], payments: [{ method: 'cash', amount: 1 }] } as any)).rejects.toThrow('cannot be a free line');
    expect(tx.salesOrderHeader.create).not.toHaveBeenCalled();
  });
});
