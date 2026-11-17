import { ForbiddenException } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { CustomersService } from './customers.service';

// Apps plan S13: only a credit controller (accounting:approve) changes a credit limit.

jest.mock('../../common/utils/shop-access', () => ({ verifyShopInTenant: jest.fn().mockResolvedValue(undefined), repairOrphanShopsForUser: jest.fn() }));

function setup(permissions: string[]) {
  const prisma = {
    customer: {
      findUnique: jest.fn().mockResolvedValue({ id: 'c1', shopId: 's1', customerName: 'Asha Stores', creditLimit: new Prisma.Decimal(500) }),
      update: jest.fn(async ({ data }: { data: { creditLimit?: Prisma.Decimal | null } }) => ({ id: 'c1', customerName: 'Asha Stores', creditLimit: data.creditLimit ?? null })),
    },
  };
  const audit = { logTenant: jest.fn() };
  const user = { id: 'u1', companyId: 'co-1', shopId: 's1', role: RoleName.ADMIN, permissions } as RequestUser;
  return { svc: new CustomersService(prisma as never, {} as never, audit as never), prisma, audit, user };
}

describe('customer credit limit', () => {
  it('refuses a changed limit on an edit without accounting:approve', async () => {
    const { svc, user, prisma } = setup(['shop:write']);
    await expect(svc.update(user, 'c1', { creditLimit: 900 })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.customer.update).not.toHaveBeenCalled();
  });

  it('saves an edit that sends the same limit back', async () => {
    const { svc, user, prisma } = setup(['shop:write']);
    await svc.update(user, 'c1', { creditLimit: 500, phone: '9800000000' });
    expect(prisma.customer.update).toHaveBeenCalled();
  });

  it('lets a credit controller change it on an edit', async () => {
    const { svc, user, prisma } = setup(['shop:write', 'accounting:approve']);
    await svc.update(user, 'c1', { creditLimit: 900 });
    expect(prisma.customer.update).toHaveBeenCalled();
  });

  it('sets and removes a limit, recording each change', async () => {
    const { svc, user, audit } = setup(['accounting:approve']);
    expect(await svc.setCreditLimit(user, 'c1', 750)).toEqual({ id: 'c1', customerName: 'Asha Stores', creditLimit: '750.00' });
    expect(audit.logTenant).toHaveBeenCalledWith(user, expect.objectContaining({ entityType: 'CUSTOMER_CREDIT_LIMIT', oldValues: { creditLimit: '500.00' }, newValues: { creditLimit: '750.00' } }));
    expect((await svc.setCreditLimit(user, 'c1', null)).creditLimit).toBeNull();
  });
});
