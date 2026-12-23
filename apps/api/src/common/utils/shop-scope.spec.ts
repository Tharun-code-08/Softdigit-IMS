import { ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import {
  assertShopScope,
  companyListWhere,
  companyShopsWhere,
  NO_SHOP,
  shopListWhere,
  storageLocationListWhere,
  supplierListWhere,
} from './shop-scope';
import type { RequestUser } from '../types/request-user';

const tenantUser = (overrides: Partial<RequestUser> = {}): RequestUser => ({
  id: 'u1',
  email: 't@example.com',
  role: RoleName.ADMIN,
  shopId: 'shop-1',
  companyId: 'co-1',
  tenantShopIds: ['shop-1', 'shop-2'],
  permissions: [],
  ...overrides,
});

describe('shop-scope helpers', () => {
  test('shopListWhere fails closed without tenant context', () => {
    const where = shopListWhere(tenantUser({ shopId: null, companyId: null, tenantShopIds: [] }));
    expect(where).toEqual({ id: { in: [] } });
  });

  test('shopListWhere keeps a shop-scoped role to its own shop, as single documents are', () => {
    // B6.1a: its own shop is its home shop plus any granted in user_shop_access (none here).
    for (const role of [RoleName.SALES, RoleName.WAREHOUSE_STAFF, RoleName.VIEWER, RoleName.STAFF]) {
      expect(shopListWhere(tenantUser({ role }))).toEqual({ id: { in: ['shop-1'] }, companyId: 'co-1' });
      expect(() => assertShopScope(tenantUser({ role }), 'shop-2')).toThrow(ForbiddenException);
    }
    // No home shop: nothing to list (and assertShopScope refuses every shop).
    expect(shopListWhere(tenantUser({ role: RoleName.SALES, shopId: null }))).toEqual({ id: { in: [NO_SHOP] }, companyId: 'co-1' });
  });

  test('company-wide roles list every shop of the company, and the shop list itself stays company-wide', () => {
    const companyWide = { OR: [{ companyId: 'co-1' }, { companyId: null, createdById: 'u1' }] };
    expect(shopListWhere(tenantUser({ role: RoleName.INVENTORY_MANAGER }))).toEqual(companyWide);
    expect(companyShopsWhere(tenantUser({ role: RoleName.SALES }))).toEqual({ id: { in: ['shop-1', 'shop-2'] } });
  });

  test('assertShopScope rejects foreign shop', () => {
    expect(() => assertShopScope(tenantUser(), 'shop-x')).toThrow(ForbiddenException);
  });

  test('storageLocationListWhere scopes by company', () => {
    const where = storageLocationListWhere(tenantUser(), undefined);
    expect(where).toEqual({
      OR: [
        { shop: { companyId: 'co-1' } },
        { shop: { companyId: null, createdById: 'u1' } },
      ],
    });
  });

  test('companyListWhere scopes to actor company', () => {
    expect(companyListWhere(tenantUser())).toEqual({ id: 'co-1' });
  });

  test('supplierListWhere requires company context', () => {
    expect(() => supplierListWhere(tenantUser({ companyId: null, shopId: null, tenantShopIds: [] }))).toThrow(
      ForbiddenException,
    );
  });
});
