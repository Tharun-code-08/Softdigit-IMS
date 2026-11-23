import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { withWorkingShop } from '../auth/strategies/jwt.strategy';
import { UserShopAccessService } from './user-shop-access.service';

// B6.1b: Admin -> Users grants shops (and a role in each) to a shop-scoped person; X-Shop-Id picks a working shop.

const admin = { id: 'admin', email: 'a@x', role: RoleName.ADMIN, shopId: 'a-1', companyId: 'A', tenantShopIds: ['a-1', 'a-2', 'a-3'], permissions: ['user:manage'] } as RequestUser;

function setup(target: { role: RoleName; shopId: string | null }, existing: { shopId: string; role?: RoleName | null }[] = []) {
  let rows = existing.map((r) => ({ shopId: r.shopId, shop: { shopNumber: r.shopId.toUpperCase(), shopName: `Shop ${r.shopId}` }, role: r.role ? { name: r.role } : null }));
  const tx = {
    userShopAccess: {
      deleteMany: jest.fn(async () => {
        rows = rows.filter((r) => r.shopId === target.shopId);
      }),
      createMany: jest.fn(async ({ data }: { data: { shopId: string; roleId: string | null }[] }) => {
        for (const d of data) rows.push({ shopId: d.shopId, shop: { shopNumber: d.shopId.toUpperCase(), shopName: `Shop ${d.shopId}` }, role: d.roleId ? { name: d.roleId.replace('role-', '') as RoleName } : null });
      }),
    },
  };
  const prisma = {
    userShopAccess: { findMany: jest.fn(async () => rows.filter((r) => r.shopId !== target.shopId)) },
    shop: { findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => id.startsWith('a-')).map((id) => ({ id }))) },
    role: { findMany: jest.fn(async ({ where }: { where: { name: { in: string[] } } }) => where.name.in.map((name) => ({ id: `role-${name}`, name }))) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const users = { get: jest.fn().mockResolvedValue({ id: 'u1', role: { name: target.role }, shopId: target.shopId }) };
  const audit = { logTenant: jest.fn() };
  return { svc: new UserShopAccessService(prisma as never, users as never, audit as never), tx, audit };
}

describe('UserShopAccessService', () => {
  it('grants shops with an optional role there, and records the change', async () => {
    const { svc, audit } = setup({ role: RoleName.SALES, shopId: 'a-1' });
    const after = await svc.set(admin, 'u1', { grants: [{ shopId: 'a-2', role: RoleName.VIEWER }, { shopId: 'a-3' }] });
    expect(after.grants.map((g) => [g.shopId, g.role])).toEqual([['a-2', RoleName.VIEWER], ['a-3', null]]);
    expect(audit.logTenant).toHaveBeenCalledWith(admin, expect.objectContaining({ entityType: 'USER_SHOP_ACCESS', entityId: 'u1', oldValues: { grants: [] } }));
  });

  it('replaces what was there and never touches the home shop', async () => {
    const { svc, tx } = setup({ role: RoleName.SALES, shopId: 'a-1' }, [{ shopId: 'a-1' }, { shopId: 'a-2' }]);
    const after = await svc.set(admin, 'u1', { grants: [{ shopId: 'a-1' }, { shopId: 'a-3' }] });
    expect(tx.userShopAccess.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', companyId: 'A', shopId: { not: 'a-1' } } });
    expect(after.grants.map((g) => g.shopId)).toEqual(['a-3']);
  });

  it('refuses a company-wide person, a shop listed twice and another company’s shop', async () => {
    await expect(setup({ role: RoleName.ACCOUNTANT, shopId: 'a-1' }).svc.set(admin, 'u1', { grants: [{ shopId: 'a-2' }] })).rejects.toThrow(
      new BadRequestException('ACCOUNTANT already works in every shop of the company'),
    );
    await expect(setup({ role: RoleName.SALES, shopId: 'a-1' }).svc.set(admin, 'u1', { grants: [{ shopId: 'a-2' }, { shopId: 'a-2' }] })).rejects.toBeInstanceOf(BadRequestException);
    // b-9 is outside the actor's shops.
    await expect(setup({ role: RoleName.SALES, shopId: 'a-1' }).svc.set(admin, 'u1', { grants: [{ shopId: 'b-9' }] })).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('withWorkingShop (X-Shop-Id)', () => {
  const sales = { id: 'u1', email: 's@x', role: RoleName.SALES, shopId: 'a-1', companyId: 'A', tenantShopIds: ['a-1', 'a-2', 'a-3'], accessibleShopIds: ['a-1', 'a-2'], permissions: [] } as RequestUser;

  it('makes a shop they may act in the working shop, keeping the home shop', () => {
    expect(withWorkingShop(sales, 'a-2')).toMatchObject({ shopId: 'a-2', homeShopId: 'a-1', accessibleShopIds: ['a-1', 'a-2'] });
  });

  it('ignores a shop they may not act in, or no header', () => {
    expect(withWorkingShop(sales, 'a-3')).toBe(sales);
    expect(withWorkingShop(sales, undefined)).toBe(sales);
    expect(withWorkingShop(sales, 'a-1')).toBe(sales);
  });

  it('lets a company-wide role pick any shop of the company', () => {
    expect(withWorkingShop(admin, 'a-3')).toMatchObject({ shopId: 'a-3', homeShopId: 'a-1' });
  });
});
