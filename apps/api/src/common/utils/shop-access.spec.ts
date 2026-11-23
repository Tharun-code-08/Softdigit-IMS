import { ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../types/request-user';
import { accessibleShopIds, assertShopScope, companyShopsWhere, NO_SHOP, shopIdsForUser, shopListWhere, storageLocationListWhere, userListWhere } from './shop-scope';

// B6.1a: which shops a person may act in and list, by role and granted access.

const user = (role: RoleName, overrides: Partial<RequestUser> = {}): RequestUser => ({
  id: 'u1',
  email: 'p@example.com',
  role,
  shopId: 'a-1',
  companyId: 'A',
  tenantShopIds: ['a-1', 'a-2', 'a-3'],
  permissions: [],
  ...overrides,
});

describe('accessible shops', () => {
  it.each([
    // [role, accessibleShopIds carried, expected accessible]
    ['OWNER (company-wide), carried', RoleName.OWNER, ['a-1', 'a-2', 'a-3'], ['a-1', 'a-2', 'a-3']],
    ['ACCOUNTANT (company-wide), not carried', RoleName.ACCOUNTANT, undefined, ['a-1', 'a-2', 'a-3']],
    ['SALES, home only', RoleName.SALES, ['a-1'], ['a-1']],
    ['SALES, home and one granted', RoleName.SALES, ['a-1', 'a-3'], ['a-1', 'a-3']],
    ['VIEWER, not carried (job actor)', RoleName.VIEWER, undefined, ['a-1']],
  ] as const)('%s', (_label, role, carried, expected) => {
    expect(accessibleShopIds(user(role, { accessibleShopIds: carried as string[] | undefined }))).toEqual(expected);
  });

  it('a shop-scoped user with no home shop and no grants has none', () => {
    expect(accessibleShopIds(user(RoleName.SALES, { shopId: null, accessibleShopIds: undefined }))).toEqual([]);
  });
});

describe('assertShopScope with granted shops', () => {
  const sales = user(RoleName.SALES, { accessibleShopIds: ['a-1', 'a-3'] });

  it('lets a shop-scoped user act in a granted shop', () => {
    expect(() => assertShopScope(sales, 'a-3')).not.toThrow();
  });

  it("refuses a shop-scoped user a company shop they weren't granted", () => {
    expect(() => assertShopScope(sales, 'a-2')).toThrow(ForbiddenException);
  });

  it('keeps company-wide roles to the company', () => {
    expect(() => assertShopScope(user(RoleName.ADMIN), 'a-2')).not.toThrow();
    expect(() => assertShopScope(user(RoleName.ADMIN), 'b-1')).toThrow(ForbiddenException);
  });
});

describe('list filters for shop-scoped roles (the leak B6.1a closes)', () => {
  it('lists only the shops a shop-scoped user may act in, not every company shop', () => {
    expect(shopListWhere(user(RoleName.SALES, { accessibleShopIds: ['a-1'] }))).toEqual({ id: { in: ['a-1'] }, companyId: 'A' });
    expect(shopListWhere(user(RoleName.SALES, { accessibleShopIds: ['a-1', 'a-3'] }))).toEqual({ id: { in: ['a-1', 'a-3'] }, companyId: 'A' });
    // The shop list itself (pickers) stays company-wide.
    expect(companyShopsWhere(user(RoleName.SALES, { accessibleShopIds: ['a-1'] }))).toEqual({ id: { in: ['a-1', 'a-2', 'a-3'] } });
    expect(shopIdsForUser(user(RoleName.WAREHOUSE_STAFF, { accessibleShopIds: ['a-1', 'a-2'] }))).toEqual(['a-1', 'a-2']);
  });

  it('fails closed for a shop-scoped user with no shops', () => {
    expect(shopListWhere(user(RoleName.SALES, { shopId: null, accessibleShopIds: [] }))).toEqual({ id: { in: [NO_SHOP] }, companyId: 'A' });
  });

  it('leaves company-wide roles on the company', () => {
    expect(shopListWhere(user(RoleName.OWNER))).toEqual({ OR: [{ companyId: 'A' }, { companyId: null, createdById: 'u1' }] });
  });
});

describe('a shop-scoped user with no shops sees nothing, never the whole company', () => {
  const homeless = user(RoleName.SALES, { shopId: null, accessibleShopIds: [] });

  it('lists the no-shop id, which callers cannot read as "every shop"', () => {
    expect(shopIdsForUser(homeless)).toEqual([NO_SHOP]);
    expect(storageLocationListWhere(homeless)).toEqual({ shopId: { in: [NO_SHOP] } });
    expect(JSON.stringify(userListWhere(homeless))).toContain(NO_SHOP);
  });
});

describe('storage locations for shop-scoped roles', () => {
  it("lists the bins of the shops a warehouse user may act in, not the company's", () => {
    expect(storageLocationListWhere(user(RoleName.WAREHOUSE_STAFF, { accessibleShopIds: ['a-1', 'a-2'] }))).toEqual({ shopId: { in: ['a-1', 'a-2'] } });
  });

  it('still scopes company-wide roles by company', () => {
    expect(storageLocationListWhere(user(RoleName.ADMIN))).toEqual({ OR: [{ shop: { companyId: 'A' } }, { shop: { companyId: null, createdById: 'u1' } }] });
  });
});
