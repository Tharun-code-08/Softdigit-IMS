import { holdsPermission } from './permission-catalog';

/**
 * Roles in a shop (B6.1a-2). A shop-scoped person granted another shop in user_shop_access may
 * have a role there that narrows their company role: in that shop they may do only what both roles
 * allow. A role-in-shop never widens anything, and the home shop always uses the company role.
 */

/** What a route asks for, as PermissionsGuard reads it: every one of `all`, or one of `any`. */
export type RoutePermissions = { all: readonly string[]; any: readonly string[] };

/** The company role's permissions that the role-in-shop also holds ('*' on either side keeps the other side). */
export function narrowPermissions(companyRole: readonly string[], shopRole: readonly string[]): string[] {
  if (companyRole.includes('*')) return [...shopRole];
  if (shopRole.includes('*')) return [...companyRole];
  const shop = new Set(shopRole);
  return companyRole.filter((permission) => holdsPermission(shop, permission));
}

/** Whether permissions satisfy a route: one of `any` when it names alternatives, else all of `all`. */
export function satisfiesRoute(permissions: readonly string[], route: RoutePermissions): boolean {
  const held = new Set(permissions);
  if (route.any.length > 0) return route.any.some((permission) => holdsPermission(held, permission));
  return route.all.every((permission) => holdsPermission(held, permission));
}
