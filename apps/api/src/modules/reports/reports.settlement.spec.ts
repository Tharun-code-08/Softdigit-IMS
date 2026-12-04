import { ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { ReportsService } from './reports.service';

describe('settlement and closing report authorization', () => {
  const prisma = { tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) }, $queryRaw: jest.fn().mockResolvedValue([]), storeClosingSession: { findMany: jest.fn().mockResolvedValue([]) } };
  const service = new ReportsService(prisma as any, { assertFeature: jest.fn() } as any, {} as any);
  const user = { companyId: 'tenant', role: RoleName.SHOP_USER, shopId: 'one', tenantShopIds: ['one', 'two'] } as any;
  beforeEach(() => jest.clearAllMocks());

  it.each(['customer', 'supplier'] as const)('denies unauthorized %s report stores before aggregation', async (party) => {
    await expect(service.outstanding(user, party, 'two')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('scopes closing history to the assigned shop with bounded pagination', async () => {
    await service.closingHistory(user, { page: 2, limit: 10 });
    expect(prisma.storeClosingSession.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ shopId: { in: ['one'] } }), skip: 10, take: 10,
    }));
  });

  it('denies closing drill-down into another store', async () => {
    await expect(service.closingHistory(user, { shop_id: 'two' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.storeClosingSession.findMany).not.toHaveBeenCalled();
  });
});
