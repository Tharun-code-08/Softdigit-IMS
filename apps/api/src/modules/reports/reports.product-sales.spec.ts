import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { ReportsService } from './reports.service';

describe('invoice-based product sales boundaries', () => {
  const prisma = { tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) }, $queryRaw: jest.fn().mockResolvedValue([]) };
  const subscription = { assertFeature: jest.fn() };
  const service = new ReportsService(prisma as any, subscription as any, {} as any);
  const user = { companyId: 'tenant', role: RoleName.SHOP_USER, shopId: 'store', tenantShopIds: ['store', 'other'] } as any;
  beforeEach(() => jest.clearAllMocks());

  it.each([
    { date_from: '2026-13-01' },
    { date_from: '2026-02-05', date_to: '2026-02-01' },
    { limit: 501 },
    { page: 0 },
  ])('rejects invalid product-sales filters before touching invoices: %j', async (filters) => {
    await expect(service.invoiceProductSales(user, filters)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('rejects a foreign drill-down store before querying', async () => {
    await expect(service.invoiceProductSales(user, { shop_id: 'other' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('reports group boundaries: category grouping defaults to product grouping', async () => {
    prisma.$queryRaw.mockResolvedValue([]).mockClear();
    await expect(service.invoiceProductSales(user, { date_from: '2026-01-01', date_to: '2026-01-31' })).resolves.toEqual(
      expect.objectContaining({ groupBy: 'product' }),
    );
    await expect(service.invoiceProductSales(user, { group_by: 'category' })).resolves.toEqual(
      expect.objectContaining({ groupBy: 'category' }),
    );
  });

  it('by template, counts each variant under its template (B3.2c)', async () => {
    prisma.$queryRaw.mockResolvedValue([]).mockClear();
    await expect(service.invoiceProductSales(user, { group_by: 'template' })).resolves.toEqual(expect.objectContaining({ groupBy: 'template' }));
    const sql = prisma.$queryRaw.mock.calls.map(([q]) => (q as { sql: string }).sql);
    // The count and the rows group sales and returns by the template (else the product itself).
    expect(sql[0].match(/COALESCE\(p\.template_id, p\.id\)/g)).toHaveLength(2);
    expect(sql[1].match(/COALESCE\(p\.template_id, p\.id\)/g)).toHaveLength(4);
    // By product, each variant stands alone.
    prisma.$queryRaw.mockClear();
    await service.invoiceProductSales(user, {});
    expect(prisma.$queryRaw.mock.calls.some(([q]) => (q as { sql: string }).sql.includes('template_id'))).toBe(false);
  });
});
