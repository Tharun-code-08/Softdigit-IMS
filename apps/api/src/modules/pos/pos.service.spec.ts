import { PosService } from './pos.service';
import { Prisma } from '@prisma/client';

describe('PosService', () => {
  const user = { id: 'u1', email: 'cashier@example.com', role: 'STAFF', shopId: 'shop1', companyId: 'company1', tenantShopIds: ['shop1'], permissions: ['shop:write'] } as any;

  function setup() {
    const tx: any = {
      idempotencyKey: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      shop: { findUnique: jest.fn().mockResolvedValue({ id: 'shop1', companyId: 'company1', taxId: null, costingMethod: 'AVERAGE' }) },
      customer: { upsert: jest.fn().mockResolvedValue({ id: 'walkin', shopId: 'shop1', customerName: 'Walk-in customer', taxId: null, isActive: true }) },
      product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', productCode: 'SKU-1', description: 'Product', uom: 'UNIT', sellingPrice: 100, gstRate: 18, companyId: 'company1' }]) },
      salesOrderHeader: { create: jest.fn().mockResolvedValue({ id: 'so1', soNumber: 'SO-1', items: [{ id: 'line1', productId: 'p1' }] }) },
      invoiceHeader: { create: jest.fn().mockResolvedValue({ id: 'inv1', invoiceNumber: 'INV-1', totalValue: 118, paidValue: 118 }) },
      paymentReceipt: { create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'pay1', ...data })) },
    };
    const prisma: any = { $transaction: jest.fn((work: any) => work(tx)) };
    const stock: any = { resolveBalance: jest.fn().mockResolvedValue(new Prisma.Decimal(10)), postMovementOnce: jest.fn() };
    const costing: any = { recordOutflow: jest.fn().mockResolvedValue({ unitCost: new Prisma.Decimal(50) }) };
    const numbers: any = { nextConfiguredShopScopedNumber: jest.fn().mockResolvedValue('SO-1'), nextConfiguredNumber: jest.fn().mockResolvedValueOnce('INV-1').mockResolvedValueOnce('RCPT-1') };
    const audit: any = { logTenant: jest.fn() };
    const subscriptions: any = { assertFeatureForShop: jest.fn() };
    return { service: new PosService(prisma, stock, costing, numbers, audit, subscriptions), tx, prisma, stock, audit };
  }

  it('creates a GST sale, one stock issue, invoice and payment atomically', async () => {
    const { service, prisma, stock, tx } = setup();
    const result = await service.completeSale(user, { shopId: 'shop1', lines: [{ productId: 'p1', quantity: 1 }], payments: [{ method: 'cash', amount: 118 }], idempotencyKey: 'sale-1' } as any);
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(tx.salesOrderHeader.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ totalValue: expect.anything(), status: 'FULFILLED' }) }));
    expect(stock.postMovementOnce).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type: 'GOODS_ISSUE', outQty: expect.anything(), sourceType: 'POS_SALE' }));
    expect(result.invoice.invoiceNumber).toBe('INV-1');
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
});
