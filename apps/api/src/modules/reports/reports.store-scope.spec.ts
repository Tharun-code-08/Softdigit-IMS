import { ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { ReportsService } from './reports.service';

describe('report store resolution', () => {
  const service = new ReportsService({} as any, {} as any, {} as any);
  const resolve = (user: any, id?: string) =>
    (service as any).resolveShopIds(user, id);
  const user = { companyId: 'tenant', role: RoleName.SHOP_USER, shopId: 'one', tenantShopIds: ['one', 'two'] };

  it('restricts a store user to their assigned store even when tenant shop IDs contain other stores', async () => {
    await expect(resolve(user)).resolves.toEqual(['one']);
    await expect(resolve(user, 'two')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects an unassigned store user and missing tenant context', async () => {
    await expect(resolve({ ...user, shopId: null })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(resolve({ ...user, companyId: null })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('preserves authorized owner consolidation', async () => {
    await expect(resolve({ ...user, role: RoleName.OWNER, shopId: null })).resolves.toEqual(['one', 'two']);
  });
});
