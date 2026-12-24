import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { HR_PAGES_KEY } from '../auth/hr-door.guard';
import { accessibleShopIds, isShopScopedRole, shopRefusal, WITHOUT_SHOP } from '../utils/shop-scope';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { PERMISSIONS_ANY_KEY } from '../decorators/require-any-permission.decorator';
import { PERMISSIONS_KEY } from '../decorators/require-permission.decorator';
import type { RequestUser } from '../types/request-user';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const requiredAny = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_ANY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest();
    const user = request.user as RequestUser | undefined;
    // B6.1a-2: what this route asks for, so a role-in-shop can narrow it in that shop (accessibleShopIds).
    // Alternatives win over a list, as below.
    // HR works for every shop, also beside a role that is kept to some. Only on the HR pages: elsewhere the role decides.
    const isForHr = !!user?.isHr && !!this.reflector.getAllAndOverride<boolean>(HR_PAGES_KEY, [context.getHandler(), context.getClass()]);
    if (user && isForHr) {
      user.accessibleShopIds = user.tenantShopIds;
      user.shopPermissions = undefined;
    }
    if (user) user.routePermissions = requiredAny?.length ? { all: [], any: requiredAny } : { all: required ?? [], any: [] };
    if (!required?.length && !requiredAny?.length) {
      // B6.2a: an API key may only call routes that ask for a permission (never self-service routes open to anyone
      // signed in, such as the person's own profile, sessions or devices, nor role-only routes).
      if (user?.apiKeyId) throw new ForbiddenException('API keys cannot be used for this request');
      if (user) this.assertShopScope(request, user, isForHr);
      return true;
    }

    if (!user) {
      throw new ForbiddenException('Authentication required');
    }

    // Build a Set once per request so all permission lookups are O(1).
    const permSet = new Set(user.permissions);
    const hasWildcard = permSet.has('*');

    if (requiredAny?.length) {
      const allowed = hasWildcard || requiredAny.some((perm) => permSet.has(perm));
      if (!allowed) {
        throw new ForbiddenException('Missing permission');
      }
    } else if (required?.length) {
      if (!hasWildcard) {
        for (const perm of required) {
          if (!permSet.has(perm)) {
            throw new ForbiddenException('Missing permission');
          }
        }
      }
    }

    this.assertShopScope(request, user, isForHr);
    return true;
  }

  /** A shop-scoped role may not name another shop, whatever the route declares. HR may ask for the people without one. */
  private assertShopScope(
    request: { params?: Record<string, unknown>; body?: Record<string, unknown>; query?: Record<string, unknown> },
    user: RequestUser,
    isForHr: boolean,
  ): void {
    const shopIdParam =
      request.params?.shopId ??
      request.params?.shop_id ??
      request.body?.shopId ??
      request.body?.shop_id ??
      request.query?.shop_id ??
      request.query?.shopId;

    if (isForHr && shopIdParam === WITHOUT_SHOP) return;
    // B6.1a: any shop it may act in (home or granted); before, only the home shop, and nothing was
    // checked for a shop-scoped user without one.
    if (isShopScopedRole(user.role) && shopIdParam && !accessibleShopIds(user).includes(String(shopIdParam))) {
      throw new ForbiddenException(shopRefusal(user, String(shopIdParam)));
    }
  }
}
