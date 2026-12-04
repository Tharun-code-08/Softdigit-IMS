import { ForbiddenException } from '@nestjs/common';
import { Prisma, RoleName, MembershipStatus } from '@prisma/client';
import type { RequestUser } from '../types/request-user';
import { memberOf } from '../auth/company-members';
import { holdsPermission } from '../auth/permission-catalog';
import { satisfiesRoute } from '../auth/shop-permissions';

const SHOP_SCOPED_ROLES = new Set<RoleName>([
  RoleName.SHOP_USER,
  RoleName.WAREHOUSE_STAFF,
  RoleName.EMPLOYEE,
  RoleName.SALES,
  RoleName.VIEWER,
  RoleName.VENDOR,
]);

function isShopScopedRole(role: RoleName): boolean {
  return SHOP_SCOPED_ROLES.has(role);
}

export { isShopScopedRole };

/**
 * The shops this user may act in (B6.1a). Company-wide roles: every shop of the company. Shop-scoped
 * roles: the home shop plus the shops granted in user_shop_access, as the request user carries them;
 * a user built without that set (job actors, tests) keeps a shop-scoped role to its home shop.
 */
export function accessibleShopIds(user: RequestUser): string[] {
  const shops = grantedShopIds(user);
  if (!user.shopPermissions || !user.routePermissions) return shops;
  // B6.1a-2: a shop where a role-in-shop doesn't allow what this route asks for is out, for this request.
  return shops.filter((shopId) => allowedInShop(user, shopId));
}

/** The shops a person may act in at all, before any role-in-shop narrows them for a route. */
function grantedShopIds(user: RequestUser): string[] {
  if (user.accessibleShopIds) return user.accessibleShopIds;
  if (isShopScopedRole(user.role)) return user.shopId ? [user.shopId] : [];
  if (user.tenantShopIds && user.tenantShopIds.length > 0) return user.tenantShopIds;
  return user.shopId ? [user.shopId] : [];
}

/** Whether a role-in-shop (if any) lets the person do what the current route asks for in this shop. */
function allowedInShop(user: RequestUser, shopId: string): boolean {
  const narrowed = user.shopPermissions?.[shopId];
  if (!narrowed || !user.routePermissions) return true;
  return satisfiesRoute(narrowed, user.routePermissions);
}

/**
 * Of `shopIds`, those where a role-in-shop (if any) still holds `permission`. For data a route's own permission does
 * not cover (supplier bills on the finance overview, which asks for shop:read), so a narrowed shop drops out just as
 * accessibleShopIds() drops it for the route. Shops with no role-in-shop use the company role, checked by the caller.
 */
export function shopIdsHolding(user: RequestUser, shopIds: readonly string[], permission: string): string[] {
  return shopIds.filter((shopId) => {
    const narrowed = user.shopPermissions?.[shopId];
    return !narrowed || satisfiesRoute(narrowed, { all: [permission], any: [] });
  });
}

/** Whether the person holds `permission` in this shop: in their company role, and in a role-in-shop if one narrows it. */
export function holdsInShop(user: RequestUser, shopId: string, permission: string): boolean {
  return holdsPermission(user.permissions ?? [], permission) && shopIdsHolding(user, [shopId], permission).length === 1;
}

/** The refusal for a shop a shop-scoped person may not use for this request. */
export function shopRefusal(user: RequestUser, shopId: string): string {
  return grantedShopIds(user).includes(shopId) && !allowedInShop(user, shopId)
    ? 'Your role in this shop does not allow this'
    : 'Shop scope mismatch';
}

/** Organisation-wide plant visibility for tenant admins (Owner, Admin, etc.). */
export function tenantCompanyShopWhere(actor: RequestUser): Prisma.ShopWhereInput | null {
  if (!actor.companyId || isShopScopedRole(actor.role)) return null;
  return {
    OR: [
      { companyId: actor.companyId },
      { companyId: null, createdById: actor.id },
    ],
  };
}

export function assertShopScope(user: RequestUser, shopId: string | null | undefined) {
  if (!shopId) return;
  if (isShopScopedRole(user.role)) {
    if (!accessibleShopIds(user).includes(shopId)) {
      throw new ForbiddenException(shopRefusal(user, shopId));
    }
    return;
  }
  const tenantShops = shopIdsForUser(user);
  if (tenantShops && tenantShops.length > 0) {
    if (!tenantShops.includes(shopId)) {
      throw new ForbiddenException('Shop scope mismatch');
    }
    return;
  }
  if (user.companyId) {
    throw new ForbiddenException('Shop scope mismatch');
  }
  if (user.shopId) {
    if (user.shopId !== shopId) {
      throw new ForbiddenException('Shop scope mismatch');
    }
    return;
  }
  throw new ForbiddenException('Shop scope mismatch');
}

/** Default plant filter: shop users and tenant admins are scoped; platform admins are not. */
export function defaultShopFilter(user: RequestUser): string | undefined {
  if (isShopScopedRole(user.role)) {
    return user.shopId ?? undefined;
  }
  if (user.companyId && user.shopId) {
    return user.shopId;
  }
  return undefined;
}

/** A shop id that matches no shop: what a shop-scoped user with no shops lists (B6.1a). */
export const NO_SHOP = '00000000-0000-0000-0000-000000000000';

/**
 * The shops a user's lists cover. A shop-scoped role covers only the shops it may act in (B6.1a);
 * before, it fell through to every shop of the company, so list filters built on this (shopListWhere,
 * userListWhere, the dashboard, products, barcodes) showed shop-scoped users other shops' records.
 * A shop-scoped user with no shops gets [NO_SHOP], never an empty list or undefined, because several
 * callers read those as "the whole company".
 */
export function shopIdsForUser(user: RequestUser): string[] | undefined {
  if (isShopScopedRole(user.role)) {
    const shops = accessibleShopIds(user);
    return shops.length > 0 ? shops : [NO_SHOP];
  }
  if (user.tenantShopIds && user.tenantShopIds.length > 0) {
    return user.tenantShopIds;
  }
  if (user.shopId) {
    return [user.shopId];
  }
  return undefined;
}

export function companyIdForUser(user: RequestUser): string | undefined {
  return user.companyId ?? undefined;
}

/**
 * Strictly require a tenant company context. Throws if missing to avoid
 * accidental global access.
 */
export function requireCompanyId(user: RequestUser): string {
  const companyId = companyIdForUser(user);
  if (!companyId) {
    throw new ForbiddenException('Organisation scope is required');
  }
  return companyId;
}

export function assertCompanyScope(user: RequestUser, companyId: string | null | undefined) {
  if (!companyId) return;
  if (user.companyId && user.companyId !== companyId) {
    throw new ForbiddenException('Company scope mismatch');
  }
}

/** Companies visible to the signed-in user (one org per tenant admin). */
export function companyListWhere(actor: RequestUser): Prisma.CompanyWhereInput {
  const companyId = companyIdForUser(actor);
  if (companyId) {
    return { id: companyId };
  }
  return { id: { in: [] } };
}

export function assertCompanyInTenant(actor: RequestUser, targetCompanyId: string) {
  const companyId = requireCompanyId(actor);
  if (targetCompanyId !== companyId) {
    throw new ForbiddenException('Company is outside your organisation');
  }
}

/**
 * Tenant-aware user filter used by the Users module: the members of the actor's company
 * (active or suspended there), narrowed to the shops the actor may see. People belong to
 * a company through their membership, so a person in several companies is listed in each.
 * - Tenant admins: members whose home shop in this company is one of its shops.
 * - Shop users: members of their own shop.
 * - Platform/demo admins (no company/shop): fail closed.
 */
export function userListWhere(actor: RequestUser): Prisma.UserWhereInput {
  const statuses = [MembershipStatus.ACTIVE, MembershipStatus.SUSPENDED];
  const tenantShops = shopIdsForUser(actor);
  if (actor.companyId) {
    return memberOf(actor.companyId, { statuses, ...(tenantShops && tenantShops.length > 0 ? { shopIds: tenantShops } : {}) });
  }
  // No company -> fail closed (a home shop only exists inside a company)
  return { id: { in: [] } };
}

/**
 * Enforce that target users belong to the actor's tenant scope.
 */
export function assertUserInTenant(actor: RequestUser, targetShopId: string | null) {
  if (!actor.companyId && !actor.shopId) {
    throw new ForbiddenException('Organisation scope is required');
  }
  // Shop-user constraint (covers shop-only roles)
  assertShopScope(actor, targetShopId);

  // Tenant admins: disallow acting on users outside their company's shops or unscoped users.
  if (actor.tenantShopIds && actor.tenantShopIds.length > 0) {
    if (!targetShopId || !actor.tenantShopIds.includes(targetShopId)) {
      throw new ForbiddenException('User is outside your organisation');
    }
  }
}

/**
 * Shops whose documents and records the signed-in user may list. A shop-scoped role
 * (sales, warehouse staff, viewer and the like) works in its own shop only, as
 * assertShopScope already enforces for single documents; everyone else sees the company.
 */
export function shopListWhere(actor: RequestUser): Prisma.ShopWhereInput {
  if (actor.companyId && isShopScopedRole(actor.role)) {
    // B6.1a: the shops it may act in (home and granted), none matching nothing.
    const shops = accessibleShopIds(actor);
    return { id: { in: shops.length > 0 ? shops : [NO_SHOP] }, companyId: actor.companyId };
  }
  return companyShopsWhere(actor);
}

/**
 * The plants of the user's company, for the shop list itself (pickers such as a
 * transfer's destination need every shop), not for whose records they may read.
 */
export function companyShopsWhere(actor: RequestUser): Prisma.ShopWhereInput {
  const companyScope = tenantCompanyShopWhere(actor);
  if (companyScope) return companyScope;

  // Every shop of the company, also for shop-scoped roles (shopIdsForUser narrows those to the
  // shops they may act in, B6.1a, which is for their records, not for this list).
  const tenantShops = actor.tenantShopIds;
  if (tenantShops && tenantShops.length > 0) {
    return { id: { in: tenantShops } };
  }
  if (actor.shopId) {
    return { id: actor.shopId };
  }
  // No tenant context -> fail closed
  return { id: { in: [] } };
}

/** Storage locations scoped via shop → company. */
export function storageLocationListWhere(
  actor: RequestUser,
  shopId?: string,
): Prisma.StorageLocationWhereInput {
  const companyId = companyIdForUser(actor);

  if (shopId) {
    assertShopScope(actor, shopId);
    if (companyId) {
      return { shopId, shop: { companyId } };
    }
    return { shopId };
  }

  // B6.1a: a shop-scoped role sees the bins of the shops it may act in, not the whole company's.
  if (isShopScopedRole(actor.role)) {
    return { shopId: { in: shopIdsForUser(actor) ?? [NO_SHOP] } };
  }

  if (companyId) {
    return {
      OR: [
        { shop: { companyId } },
        { shop: { companyId: null, createdById: actor.id } },
      ],
    };
  }

  const tenantShops = shopIdsForUser(actor);
  if (tenantShops && tenantShops.length > 0) {
    return { shopId: { in: tenantShops } };
  }
  if (actor.shopId) {
    return { shopId: actor.shopId };
  }
  // No tenant context -> fail closed
  return { shopId: { in: [] } };
}

/** Suppliers are company-scoped (not shop-scoped). */
export function supplierListWhere(actor: RequestUser): Prisma.SupplierWhereInput {
  const companyId = requireCompanyId(actor);
  return { companyId };
}

export function assertSupplierInTenant(actor: RequestUser, supplierCompanyId: string | null) {
  const companyId = requireCompanyId(actor);
  if (supplierCompanyId !== companyId) {
    throw new ForbiddenException('Supplier is outside your organisation');
  }
}
