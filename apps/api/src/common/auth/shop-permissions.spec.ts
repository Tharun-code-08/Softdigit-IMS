import { ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../types/request-user';
import { accessibleShopIds, assertShopScope, shopListWhere } from '../utils/shop-scope';
import { narrowPermissions, satisfiesRoute } from './shop-permissions';

// B6.1a-2: a role in a granted shop narrows a shop-scoped person's company role there, never widens it.

describe('narrowPermissions (company role ∩ role-in-shop)', () => {
  it.each([
    ['keeps what both allow', ['shop:read', 'goods_receipt:create', 'report:view'], ['shop:read', 'report:view', 'damage:read'], ['shop:read', 'report:view']],
    ['never adds what the company role lacks', ['shop:read'], ['shop:read', 'shop:write', 'billing:write'], ['shop:read']],
    ['a shop role with everything leaves the company role', ['shop:read', 'goods_issue:create'], ['*'], ['shop:read', 'goods_issue:create']],
    ['a company role with everything takes the shop role', ['*'], ['shop:read'], ['shop:read']],
    ['nothing in common is nothing', ['goods_receipt:create'], ['report:view'], []],
  ])('%s', (_label, company, shop, expected) => {
    expect(narrowPermissions(company, shop)).toEqual(expected);
  });
});

describe('satisfiesRoute', () => {
  it('needs every listed permission, or one of the alternatives', () => {
    expect(satisfiesRoute(['shop:read', 'report:view'], { all: ['shop:read', 'report:view'], any: [] })).toBe(true);
    expect(satisfiesRoute(['shop:read'], { all: ['shop:read', 'report:view'], any: [] })).toBe(false);
    expect(satisfiesRoute(['billing:write'], { all: [], any: ['shop:write', 'billing:write'] })).toBe(true);
    expect(satisfiesRoute(['shop:read'], { all: [], any: ['shop:write', 'billing:write'] })).toBe(false);
    // A route that asks for nothing is satisfied.
    expect(satisfiesRoute([], { all: [], any: [] })).toBe(true);
  });
});

describe('a narrowed shop for the current route', () => {
  // Warehouse staff at home in a-1, granted a-2 as a viewer there.
  const staff = (route?: RequestUser['routePermissions']): RequestUser => ({
    id: 'u1',
    email: 'w@example.com',
    role: RoleName.WAREHOUSE_STAFF,
    shopId: 'a-1',
    companyId: 'A',
    tenantShopIds: ['a-1', 'a-2', 'a-3'],
    accessibleShopIds: ['a-1', 'a-2'],
    permissions: ['shop:read', 'goods_receipt:read', 'goods_receipt:create'],
    shopPermissions: { 'a-2': ['shop:read', 'goods_receipt:read'] },
    routePermissions: route,
  });

  it('keeps the shop where the role-in-shop allows the route', () => {
    expect(accessibleShopIds(staff({ all: ['goods_receipt:read'], any: [] }))).toEqual(['a-1', 'a-2']);
    expect(shopListWhere(staff({ all: ['goods_receipt:read'], any: [] }))).toEqual({ id: { in: ['a-1', 'a-2'] }, companyId: 'A' });
  });

  it("drops it where it doesn't, with a refusal that says so", () => {
    const creating = staff({ all: ['goods_receipt:create'], any: [] });
    expect(accessibleShopIds(creating)).toEqual(['a-1']);
    expect(() => assertShopScope(creating, 'a-2')).toThrow(new ForbiddenException('Your role in this shop does not allow this'));
    // The home shop always uses the company role; a shop never granted is still a plain mismatch.
    expect(() => assertShopScope(creating, 'a-1')).not.toThrow();
    expect(() => assertShopScope(creating, 'a-3')).toThrow(new ForbiddenException('Shop scope mismatch'));
  });

  it('applies nothing outside a route (job actors, internal calls)', () => {
    expect(accessibleShopIds(staff(undefined))).toEqual(['a-1', 'a-2']);
  });
});
