import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { UsersService } from './users.service';

const admin: RequestUser = {
  id: 'admin-1',
  email: 'admin@example.com',
  role: RoleName.ADMIN,
  shopId: 'shop-1',
  companyId: 'co-1',
  tenantShopIds: ['shop-1'],
  permissions: ['user:manage'],
};
const owner: RequestUser = { ...admin, id: 'owner-1', role: RoleName.OWNER };

const ownerRow = {
  id: 'owner-1',
  email: 'owner@example.com',
  roleId: 'role-owner',
  shopId: 'shop-1',
  isActive: true,
  role: { id: 'role-owner', name: RoleName.OWNER },
  // Their membership in co-1: role and home shop as the company sees them.
  memberships: [{ roleId: 'role-owner', defaultShopId: 'shop-1', role: { id: 'role-owner', name: RoleName.OWNER }, defaultShop: null }],
};

function build(prismaOverrides: Record<string, unknown> = {}) {
  const prisma = {
    user: { findFirst: jest.fn().mockResolvedValue(ownerRow), findUnique: jest.fn().mockResolvedValue(ownerRow), count: jest.fn().mockResolvedValue(0), update: jest.fn() },
    shop: { findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1' }) },
    role: { findFirst: jest.fn(), findMany: jest.fn() },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
    ...prismaOverrides,
  } as any;
  const audit = { log: jest.fn(), logTenant: jest.fn() } as any;
  const service = new UsersService(prisma, { get: jest.fn() } as any, audit, {} as any, {} as any, {} as any, { del: jest.fn() } as any);
  return { service, prisma };
}

describe('UsersService owner protection', () => {
  it('stops an Admin from resetting the Owner password', async () => {
    const { service, prisma } = build();
    await expect(service.update(admin, 'owner-1', { password: 'NewPassw0rd!' } as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('stops an Admin from deleting the Owner', async () => {
    const { service } = build();
    await expect(service.remove(admin, 'owner-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses to remove the last active Owner', async () => {
    const { service } = build();
    const other: RequestUser = { ...owner, id: 'owner-2' };
    await expect(service.remove(other, 'owner-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('never selects credential columns', async () => {
    const { service, prisma } = build();
    await service.get(owner, 'owner-1');
    expect(prisma.user.findFirst.mock.calls[0][0].omit).toEqual({
      passwordHash: true,
      refreshTokenHash: true,
      mfaSecretEncrypted: true,
    });
  });
});

describe('UsersService per-company view (multi-workspace)', () => {
  it('finds a person only among the company members and shows their role and shop there', async () => {
    const elsewhere = { ...ownerRow, roleId: 'role-viewer', shopId: 'other-shop', role: { id: 'role-viewer', name: RoleName.VIEWER }, memberships: [{ roleId: 'role-sales', defaultShopId: 'shop-1', role: { id: 'role-sales', name: RoleName.SALES }, defaultShop: { id: 'shop-1' } }] };
    const { service, prisma } = build({ user: { findFirst: jest.fn().mockResolvedValue(elsewhere) } });
    const shown = await service.get(owner, 'owner-1');
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual(expect.objectContaining({ id: 'owner-1', memberships: { some: expect.objectContaining({ companyId: 'co-1' }) } }));
    expect(shown).toMatchObject({ roleId: 'role-sales', role: { name: RoleName.SALES }, shopId: 'shop-1' });
    expect(shown).not.toHaveProperty('memberships');
  });

  it('counts other Owners among the company members when protecting the last Owner', async () => {
    const { service, prisma } = build();
    const other: RequestUser = { ...owner, id: 'owner-2' };
    await expect(service.remove(other, 'owner-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.count.mock.calls[0][0].where).toEqual(expect.objectContaining({ memberships: { some: expect.objectContaining({ companyId: 'co-1', role: { name: { in: [RoleName.OWNER] } } }) } }));
  });
});

describe('UsersService role permissions', () => {
  it('saves edits as a company override instead of changing the shared role', async () => {
    const { service, prisma } = build({
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'r-sales', name: RoleName.SALES, permissions: [] }) },
    });
    await service.updateRolePermissions(admin, 'SALES', ['quote:read']);
    expect(prisma.systemSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: 'role_permissions_v1:company:co-1' } }),
    );
    expect(prisma.role.update).toBeUndefined();
  });

  it('refuses to edit Owner or Admin permissions', async () => {
    const { service } = build({
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'r-admin', name: RoleName.ADMIN, permissions: [] }) },
    });
    await expect(service.updateRolePermissions(owner, 'ADMIN', ['quote:read'])).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rejects the wildcard permission', async () => {
    const { service } = build({
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'r-sales', name: RoleName.SALES, permissions: [] }) },
    });
    await expect(service.updateRolePermissions(owner, 'SALES', ['*'])).rejects.toBeInstanceOf(BadRequestException);
  });

  // Apps plan S8b: roles:manage given to someone who is not an org admin cannot escalate.
  it('lets a non-admin with roles:manage grant only permissions they hold', async () => {
    const { service, prisma } = build({
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'r-sales', name: RoleName.SALES, permissions: [] }) },
    });
    const manager: RequestUser = { ...admin, id: 'm-1', role: RoleName.INVENTORY_MANAGER, permissions: ['roles:manage', 'quote:read', 'product:read'] };
    await expect(service.updateRolePermissions(manager, 'SALES', ['quote:read', 'user:manage'])).rejects.toThrow('user:manage');
    expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
    await service.updateRolePermissions(manager, 'SALES', ['quote:read', 'product:read']);
    expect(prisma.systemSetting.upsert).toHaveBeenCalled();
  });
});

describe('UsersService platform admin emails', () => {
  // Platform admin status follows the account's email, so a tenant must not be
  // able to put an allowlisted address on an account it controls.
  function buildWithAllowlist() {
    const prisma = { user: { findUnique: jest.fn() } } as any;
    const config = { get: jest.fn((key: string) => (key === 'PLATFORM_ADMIN_EMAILS' ? 'root@platform.test' : undefined)) } as any;
    const service = new UsersService(prisma, config, { log: jest.fn() } as any, {} as any, {} as any, {} as any, { del: jest.fn() } as any);
    return { service, prisma };
  }

  it('refuses to create a user with an allowlisted email', async () => {
    const { service, prisma } = buildWithAllowlist();
    await expect(
      service.create(owner, { name: 'Mallory', email: 'Root@Platform.test', password: 'long-enough-pass', roleId: 'role-staff', shopId: 'shop-1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('refuses to invite an allowlisted email', async () => {
    const { service, prisma } = buildWithAllowlist();
    await expect(service.invite(owner, { email: 'root@platform.test', roleId: 'role-staff' } as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
