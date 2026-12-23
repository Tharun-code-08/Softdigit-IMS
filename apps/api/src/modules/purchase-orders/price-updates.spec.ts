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
});
