import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { recordPriceUpdates } from './price-updates';
import { PriceUpdatesService } from './price-updates.service';

const D = (n: number | string) => new Prisma.Decimal(n);
const by = { companyId: 'c1', userId: 'u1' };

function db(template: string | null, products = [{ id: 'rice', purchasePrice: D(40), category: 'Food' }, { id: 'oil', purchasePrice: D(100), category: 'Food' }, { id: 'svc', purchasePrice: D(0), category: 'Service' }]) {
  return {
    companySetting: { findUnique: jest.fn().mockResolvedValue(template ? { value: template } : null) },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
    product: { findMany: jest.fn().mockResolvedValue(products), update: jest.fn() },
    productPriceUpdate: { createMany: jest.fn(({ data }: { data: unknown[] }) => Promise.resolve({ count: data.length })) },
  };
}
const order = (items: { productId: string; rate: Prisma.Decimal; lineDescription?: string }[]) => ({ id: 'po1', shopId: 's1', items });

describe('recordPriceUpdates', () => {
  it('keeps only the lines whose rate differs from the product price, and leaves the product alone', async () => {
    const tx = db('guest-house');
    await expect(recordPriceUpdates(tx as never, order([{ productId: 'rice', rate: D(50) }, { productId: 'oil', rate: D('100.00') }]), by)).resolves.toBe(1);
    const { data, skipDuplicates } = tx.productPriceUpdate.createMany.mock.calls[0][0] as unknown as { data: Record<string, unknown>[]; skipDuplicates: boolean };
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ productId: 'rice', companyId: 'c1', shopId: 's1', poHeaderId: 'po1', createdById: 'u1' });
    expect([String(data[0].oldPrice), String(data[0].newPrice)]).toEqual(['40', '50']);
    expect(skipDuplicates).toBe(true);
    expect(tx.product.update).not.toHaveBeenCalled();
  });

  it('does nothing for a company on another template', async () => {
    const tx = db(null);
    await expect(recordPriceUpdates(tx as never, order([{ productId: 'rice', rate: D(50) }]), by)).resolves.toBe(0);
    expect(tx.product.findMany).not.toHaveBeenCalled();
  });

  it('keeps four decimals of the rate', async () => {
    const tx = db('guest-house');
    await expect(recordPriceUpdates(tx as never, order([{ productId: 'rice', rate: D('40.0004') }]), by)).resolves.toBe(1);
    expect(String((tx.productPriceUpdate.createMany.mock.calls[0][0].data[0] as Record<string, unknown>).newPrice)).toBe('40.0004');
  });

  it('leaves out described lines, which have no product price', async () => {
    const tx = db('guest-house');
    await expect(recordPriceUpdates(tx as never, order([{ productId: 'svc', rate: D(500), lineDescription: 'Cleaning' }]), by)).resolves.toBe(0);
    expect(tx.productPriceUpdate.createMany).not.toHaveBeenCalled();
  });
});

describe('PriceUpdatesService', () => {
  const user = { id: 'u1', companyId: 'c1', role: 'OWNER', tenantShopIds: ['s1'] };
  const prisma = {
    productPriceUpdate: { fields: { oldPrice: 'OLD' }, findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValueOnce(3).mockResolvedValueOnce(2) },
    $transaction: jest.fn((all: Promise<unknown>[]) => Promise.all(all)),
  };
  const service = new PriceUpdatesService(prisma as never);

  it('filters by both days, inside the company', async () => {
    const result = await service.list(user as never, { from: '2026-12-01', to: '2026-12-15' });
    const where = prisma.productPriceUpdate.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ companyId: 'c1', changedOn: { gte: new Date('2026-12-01T00:00:00Z'), lte: new Date('2026-12-15T00:00:00Z') } });
    expect(result.meta).toMatchObject({ total: 5, increased: 3, decreased: 2 });
  });

  it('refuses dates the wrong way round or that do not exist', async () => {
    await expect(service.list(user as never, { from: '2026-12-15', to: '2026-12-01' })).rejects.toThrow(BadRequestException);
    await expect(service.list(user as never, { from: '2026-02-31' })).rejects.toThrow(BadRequestException);
  });

  describe('what was ordered at the new price', () => {
    const change = (id: string, oldPrice: string, newPrice: string, items: { productId: string; orderQty: string; rate: string }[]) => ({
      id, productId: 'p', changedOn: new Date('2026-12-10T00:00:00Z'), oldPrice: D(oldPrice), newPrice: D(newPrice), product: {}, shop: {},
      purchaseOrder: { id: 'po', poNumber: 'PO-1', supplier: 'S', oneTimeSupplierName: null, status: 'CONFIRMED', items: items.map((i) => ({ productId: i.productId, orderQty: D(i.orderQty), rate: D(i.rate) })) },
    });
    const rows = [
      change('fell', '9.5', '4.66', [{ productId: 'p', orderQty: '189', rate: '4.66' }]),
      change('gone', '1', '2', [{ productId: 'p', orderQty: '5', rate: '3' }]),
      change('small', '10', '11', [{ productId: 'p', orderQty: '2', rate: '11' }]),
      // The same product twice at the new rate counts once over both lines; another product's line does not count.
      change('big', '92', '140', [{ productId: 'p', orderQty: '60', rate: '140' }, { productId: 'p', orderQty: '40', rate: '140' }, { productId: 'x', orderQty: '7', rate: '140' }]),
    ];
    const findMany = jest.fn(({ where }: { where: { id?: { in: string[] } } }) => Promise.resolve(where.id ? rows.filter((r) => where.id!.in.includes(r.id)) : rows));
    const sorted = new PriceUpdatesService({ productPriceUpdate: { fields: { oldPrice: 'OLD' }, findMany, count: jest.fn().mockResolvedValue(2) }, $transaction: (all: Promise<unknown>[]) => Promise.all(all) } as never);

    it('gives the quantity and its value at both prices', async () => {
      const { data } = await sorted.list(user as never, {});
      expect(data.find((r) => r.id === 'big')).toMatchObject({ quantity: 100, oldValue: 9200, newValue: 14000, valueChange: 4800 });
      expect(data.find((r) => r.id === 'fell')).toMatchObject({ quantity: 189, oldValue: 1795.5, newValue: 880.74, valueChange: -914.76 });
      expect(data.find((r) => r.id === 'gone')).toMatchObject({ quantity: null, oldValue: null, newValue: null, valueChange: null });
    });

    it('puts the biggest rise first and the biggest fall last, over all pages', async () => {
      const ids = async (page: number) => (await sorted.list(user as never, { sort: 'change', limit: 2, page })).data.map((r) => r.id);
      expect(await ids(1)).toEqual(['big', 'small']);
      expect(await ids(2)).toEqual(['gone', 'fell']);
    });
  });
});
