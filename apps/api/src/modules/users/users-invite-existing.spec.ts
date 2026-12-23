import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { UsersService } from './users.service';

const admin: RequestUser = {
  id: 'admin-1', email: 'admin@example.com', role: RoleName.ADMIN, shopId: 'shop-1', companyId: 'co-1', tenantShopIds: ['shop-1'], permissions: ['user:manage'],
};

describe('UsersService.invite and existing accounts (multi-workspace 4d)', () => {
  function harness(member: unknown) {
    const prisma = {
      user: { findFirst: jest.fn().mockResolvedValue(member), findUnique: jest.fn().mockResolvedValue({ id: 'admin-1', shop: null }) },
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'role-sales', name: RoleName.SALES }), findUnique: jest.fn().mockResolvedValue({ id: 'role-sales', name: RoleName.SALES }) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      company: { findUnique: jest.fn().mockResolvedValue({ companyName: 'Asha Traders' }) },
      $transaction: jest.fn(async () => { throw new Error('stop after the checks'); }),
    } as any;
    const subscriptions = { resolveCompanyIdForUser: jest.fn().mockResolvedValue('co-1'), assertUserLimit: jest.fn() };
    const service = new UsersService(prisma, { get: jest.fn() } as any, { log: jest.fn() } as any, {} as any, subscriptions as any, {} as any, { del: jest.fn() } as any);
    return { service, prisma };
  }
  const dto = { email: 'Ravi@Example.com', roleId: RoleName.SALES } as any;

  it('lets an admin invite someone who has an account in another workspace', async () => {
    const { service, prisma } = harness(null);
    await expect(service.invite(admin, dto)).rejects.toThrow('stop after the checks');
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual(expect.objectContaining({ email: 'ravi@example.com', memberships: { some: expect.objectContaining({ companyId: 'co-1' }) } }));
  });

  it('refuses someone already active here, and points to reactivation for a deactivated one', async () => {
    await expect(harness({ memberships: [{ status: 'ACTIVE', role: { name: 'SALES' } }] }).service.invite(admin, dto)).rejects.toThrow('already a member of your workspace');
    await expect(harness({ memberships: [{ status: 'SUSPENDED', role: { name: 'SALES' } }] }).service.invite(admin, dto)).rejects.toThrow('Reactivate them');
  });

  it('lets an admin invite someone with a staff login to a paid role', async () => {
    await expect(harness({ memberships: [{ status: 'ACTIVE', role: { name: 'STAFF' } }] }).service.invite(admin, dto)).rejects.toThrow('stop after the checks');
  });

  it('creating a user with a password is refused for an email that already has an account', async () => {
    const { service, prisma } = harness(null);
    prisma.user.findUnique.mockResolvedValue({ id: 'someone' });
    await expect(service.create(admin, { email: 'ravi@example.com', name: 'Ravi', password: 'Long-enough-1', roleId: RoleName.SALES } as any)).rejects.toThrow('Invite them instead');
  });
});
