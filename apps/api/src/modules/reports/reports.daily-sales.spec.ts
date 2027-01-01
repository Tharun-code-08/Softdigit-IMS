import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { ReportsService } from './reports.service';

describe('daily sales input and authorization boundaries', () => {
  const prisma = { tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) }, $queryRaw: jest.fn().mockResolvedValue([]) };
  const subscription = { assertFeature: jest.fn() };
  const service = new ReportsService(prisma as any, subscription as any, {} as any);
  const user = { companyId: 'tenant', role: RoleName.SHOP_USER, shopId: 'store', tenantShopIds: ['store', 'other'] } as any;
  beforeEach(() => jest.clearAllMocks());

  it.each([{ date_from: '2026-02-30' }, { date_from: '01/02/2026' }, { date_from: '2026-02-02', date_to: '2026-02-01' }, { limit: 501 }, { page: -1 }])('rejects invalid filters before querying transactions: %j', async (filters) => {
    await expect(service.dailySales(user, filters)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('rejects another store before querying transactions', async () => {
    await expect(service.dailySales(user, { shop_id: 'other' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('handles an empty authorized period', async () => {
    await expect(service.dailySales(user, { date_from: '2026-01-01', date_to: '2026-01-31' })).resolves.toEqual([]);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('counts no receipt that was reversed as money received', async () => {
    await service.dailySales(user, { date_from: '2026-01-01', date_to: '2026-01-31' });
    const { strings } = prisma.$queryRaw.mock.calls[0][0] as { strings: readonly string[] };
    expect(strings.join('?')).toMatch(/FROM payment_receipts p [\s\S]*AND p\.reversed_at IS NULL/);
  });
});
