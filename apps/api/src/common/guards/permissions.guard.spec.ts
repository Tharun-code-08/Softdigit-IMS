import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RoleName } from '@prisma/client';
import { HrPages } from '../auth/hr-door.guard';
import { Public } from '../decorators/public.decorator';
import { RequirePermission } from '../decorators/require-permission.decorator';
import { PermissionsGuard } from './permissions.guard';

class Routes {
  undeclared() {}
  @RequirePermission('stock:read')
  declared() {}
  @Public()
  open() {}
  @HrPages()
  @RequirePermission('employee:read')
  hr() {}
}

type Req = { user?: unknown; params?: object; body?: object; query?: object };

function context(handler: keyof Routes, req: Req): ExecutionContext {
  return {
    getHandler: () => Routes.prototype[handler],
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

const shopUser = { id: 'u1', role: RoleName.SHOP_USER, shopId: 'shop-a', permissions: ['stock:read'] };
const owner = { id: 'u2', role: RoleName.OWNER, shopId: null, permissions: ['*'] };

describe('PermissionsGuard', () => {
  const guard = new PermissionsGuard(new Reflector());

  it('lets HR name every shop of the company on the HR pages, beside a role that is kept to one, and only there', () => {
    const person = () => ({
      id: 'u3', role: RoleName.SALES, shopId: 'shop-a', permissions: ['stock:read', 'employee:read'],
      tenantShopIds: ['shop-a', 'shop-b'], accessibleShopIds: ['shop-a'], shopPermissions: { 'shop-b': [] }, isHr: true,
    });
    expect(guard.canActivate(context('hr', { user: person(), query: { shopId: 'shop-b' } }))).toBe(true);
    expect(() => guard.canActivate(context('hr', { user: person(), query: { shopId: 'of-another-company' } }))).toThrow('Shop scope mismatch');
    expect(() => guard.canActivate(context('declared', { user: person(), query: { shopId: 'shop-b' } }))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(context('hr', { user: { ...person(), isHr: undefined }, query: { shopId: 'shop-b' } }))).toThrow(ForbiddenException);
  });

  it('lets HR ask for the people without a shop on the HR pages, and nobody else who is kept to shops', () => {
    const hrAlone = { id: 'u4', role: RoleName.STAFF, shopId: 'shop-a', permissions: ['stock:read', 'employee:read'], tenantShopIds: ['shop-a', 'shop-b'], isHr: true };
    const asks = (user: object) => ({ user: { ...user }, query: { shopId: 'none' } });
    expect(guard.canActivate(context('hr', asks(hrAlone)))).toBe(true);
    expect(guard.canActivate(context('hr', asks({ ...hrAlone, role: RoleName.SALES })))).toBe(true);
    expect(() => guard.canActivate(context('declared', asks(hrAlone)))).toThrow('Shop scope mismatch');
    expect(() => guard.canActivate(context('hr', asks({ ...hrAlone, role: RoleName.SALES, isHr: undefined })))).toThrow('Shop scope mismatch');
    expect(guard.canActivate(context('hr', asks(owner)))).toBe(true);
  });

  describe.each(['undeclared', 'declared'] as const)('shop scope on a route that is %s', (handler) => {
    it.each([
      ['params', { params: { shopId: 'shop-b' } }],
      ['body', { body: { shopId: 'shop-b' } }],
      ['query', { query: { shop_id: 'shop-b' } }],
    ])('refuses a shop-scoped role naming another shop in %s', (_where, req) => {
      expect(() => guard.canActivate(context(handler, { user: shopUser, ...req }))).toThrow(
        new ForbiddenException('Shop scope mismatch'),
      );
    });

    it('allows the user\'s own shop and requests naming no shop', () => {
      expect(guard.canActivate(context(handler, { user: shopUser, params: { shopId: 'shop-a' } }))).toBe(true);
      expect(guard.canActivate(context(handler, { user: shopUser }))).toBe(true);
    });

    it('does not limit company-wide roles', () => {
      expect(guard.canActivate(context(handler, { user: owner, params: { shopId: 'shop-b' } }))).toBe(true);
    });
  });

  // B6.1a: a shop-scoped role may name any shop it may act in, and nothing else.
  it('allows a granted shop and refuses the rest, also with no home shop', () => {
    const granted = { ...shopUser, accessibleShopIds: ['shop-a', 'shop-c'] };
    expect(guard.canActivate(context('declared', { user: granted, params: { shopId: 'shop-c' } }))).toBe(true);
    expect(() => guard.canActivate(context('declared', { user: granted, params: { shopId: 'shop-b' } }))).toThrow(ForbiddenException);
    const homeless = { ...shopUser, shopId: null, accessibleShopIds: [] };
    expect(() => guard.canActivate(context('declared', { user: homeless, query: { shop_id: 'shop-b' } }))).toThrow(ForbiddenException);
  });

  // B6.1a-2: the guard records what the route asks for, and a role-in-shop narrows a named shop.
  it('refuses a granted shop whose role-in-shop lacks what the route asks for', () => {
    const narrowed = { ...shopUser, permissions: ['stock:read', 'stock:write'], accessibleShopIds: ['shop-a', 'shop-c'], shopPermissions: { 'shop-c': ['stock:read'] } };
    // The declared route asks for stock:read: allowed in shop-c.
    expect(guard.canActivate(context('declared', { user: narrowed, params: { shopId: 'shop-c' } }))).toBe(true);
    expect((narrowed as { routePermissions?: unknown }).routePermissions).toEqual({ all: ['stock:read'], any: [] });
    // A role in shop-c without stock:read: refused, saying why.
    const viewerThere = { ...narrowed, shopPermissions: { 'shop-c': [] as string[] } };
    expect(() => guard.canActivate(context('declared', { user: viewerThere, params: { shopId: 'shop-c' } }))).toThrow(
      new ForbiddenException('Your role in this shop does not allow this'),
    );
    // The home shop keeps the company role.
    expect(guard.canActivate(context('declared', { user: viewerThere, params: { shopId: 'shop-a' } }))).toBe(true);
  });

  it('still requires declared permissions', () => {
    const noPerms = { ...shopUser, permissions: [] };
    expect(() => guard.canActivate(context('declared', { user: noPerms }))).toThrow(new ForbiddenException('Missing permission'));
    expect(() => guard.canActivate(context('declared', {}))).toThrow(new ForbiddenException('Authentication required'));
  });

  it('skips public routes and undeclared routes with no user', () => {
    expect(guard.canActivate(context('open', { params: { shopId: 'shop-b' } }))).toBe(true);
    expect(guard.canActivate(context('undeclared', { params: { shopId: 'shop-b' } }))).toBe(true);
  });

  it('B6.2a: lets an API key through only routes that ask for a permission it holds', () => {
    const key = { ...owner, permissions: ['stock:read'], apiKeyId: 'k1' };
    expect(guard.canActivate(context('declared', { user: key }))).toBe(true);
    expect(() => guard.canActivate(context('undeclared', { user: key }))).toThrow(new ForbiddenException('API keys cannot be used for this request'));
    expect(() => guard.canActivate(context('declared', { user: { ...key, permissions: [] } }))).toThrow(ForbiddenException);
    expect(guard.canActivate(context('open', { user: key }))).toBe(true);
  });
});
