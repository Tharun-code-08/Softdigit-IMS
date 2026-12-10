import { Prisma, TaxPreference } from '@prisma/client';
import { ProductTaxService } from './product-tax.service';

/** Compliance "Product tax": the list, the missing-HSN filter and the audited edit, scoped to the user's shops. */

const row = (over: Record<string, unknown> = {}) => ({
  id: 'p1', productCode: 'SKU-1', description: 'Widget', category: 'Tools', hsnCode: null as string | null,
  gstRate: new Prisma.Decimal(18), taxPreference: TaxPreference.TAXABLE, isActive: true, ...over,
});

function setup(rows = [row()], hsn: Array<{ code: string; rate: number }> = []) {
  const prisma = {
    product: {
      findMany: jest.fn().mockResolvedValue(rows),
      count: jest.fn().mockResolvedValue(rows.length),
      findFirst: jest.fn().mockResolvedValue(rows[0] ?? null),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...rows[0], ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) })),
    },
    hsnCode: {
      findMany: jest.fn().mockResolvedValue(hsn.map((h) => ({ code: h.code, itemTaxTemplate: { name: `GST ${h.rate}%`, gstRate: new Prisma.Decimal(h.rate), cessRate: new Prisma.Decimal(0), cessPerUnit: new Prisma.Decimal(0) } }))),
    },
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const user = { id: 'u1', companyId: 'co-1', shopId: 's1', role: 'OWNER', tenantShopIds: ['s1'], permissions: ['compliance:write'] } as never;
  return { svc: new ProductTaxService(prisma as never, audit as never), prisma, audit, user };
}

describe('ProductTaxService.list', () => {
  it('lists active products of the user’s shops with the rate a document would charge', async () => {
    const { svc, prisma, user } = setup([row({ hsnCode: '7113' })], [{ code: '7113', rate: 3 }]);
    const r = await svc.list(user, {});
    expect(r.items[0]).toMatchObject({ productCode: 'SKU-1', hsnCode: '7113', gstRate: 18, effectiveGstRate: '3', gstRateSource: 'HSN' });
    const where = prisma.product.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('"companyId":"co-1"');
    expect(JSON.stringify(where)).toContain('"shopId":{"in":["s1"]}');
    expect(JSON.stringify(where)).toContain('"isActive":true');
  });

  it('filters to products with no HSN and still counts them all in the summary', async () => {
    const { svc, prisma, user } = setup();
    await svc.list(user, { missingHsn: true, search: 'wid', page: 2, limit: 10 });
    const first = prisma.product.findMany.mock.calls[0][0];
    expect(JSON.stringify(first.where)).toContain('"hsnCode":null');
    expect(JSON.stringify(first.where)).toContain('"contains":"wid"');
    expect(first.skip).toBe(10);
    expect(first.take).toBe(10);
    // The second count is the summary: no search, no page.
    const summaryWhere = prisma.product.count.mock.calls[1][0].where;
    expect(JSON.stringify(summaryWhere)).toContain('"hsnCode":null');
    expect(JSON.stringify(summaryWhere)).not.toContain('wid');
  });
});

describe('ProductTaxService.update', () => {
  it('changes only what was sent and audits the change', async () => {
    const { svc, prisma, audit, user } = setup();
    const r = await svc.update(user, 'p1', { hsnCode: '7113', gstRate: 5 });
    expect(prisma.product.update.mock.calls[0][0].data).toMatchObject({ hsnCode: '7113', updatedById: 'u1' });
    expect(prisma.product.update.mock.calls[0][0].data.taxPreference).toBeUndefined();
    expect(Number(prisma.product.update.mock.calls[0][0].data.gstRate)).toBe(5);
    expect(audit.log).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(audit.log.mock.calls[0][0]);
    expect(logged).toContain('"hsnCode"');
    expect(logged).toContain('"gstRate"');
    expect(logged).not.toContain('"taxPreference"');
    expect(r.hsnCode).toBe('7113');
  });

  it('clears the HSN code with null or blank and leaves the other fields alone', async () => {
    const { svc, prisma, user } = setup([row({ hsnCode: '7113' })]);
    await svc.update(user, 'p1', { hsnCode: '  ' });
    const data = prisma.product.update.mock.calls[0][0].data;
    expect(data.hsnCode).toBeNull();
    expect(data.gstRate).toBeUndefined();
  });

  it('writes and audits nothing when nothing changed', async () => {
    const { svc, prisma, audit, user } = setup([row({ hsnCode: '7113' })]);
    await svc.update(user, 'p1', { hsnCode: '7113', gstRate: 18, taxPreference: TaxPreference.TAXABLE });
    expect(prisma.product.update).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('is not found for a product outside the user’s shops', async () => {
    const { svc, prisma, user } = setup();
    prisma.product.findFirst.mockResolvedValue(null);
    await expect(svc.update(user, 'p1', { gstRate: 5 })).rejects.toThrow('Product not found');
    expect(JSON.stringify(prisma.product.findFirst.mock.calls[0][0].where)).toContain('"shopId":{"in":["s1"]}');
  });
});
