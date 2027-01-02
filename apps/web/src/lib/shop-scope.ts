import type { AuthUser } from '@/store/authStore';
import { isOrgAdminUser, isShopScopedUser } from '@/lib/roles';

/** Plant-locked accounts (warehouse staff, viewer, vendor, legacy shop user). */
export function isShopOnlyUser(user: AuthUser | null | undefined): boolean {
  return isShopScopedUser(user);
}

export function isAdminUser(user: AuthUser | null | undefined): boolean {
  return isOrgAdminUser(user);
}

/** Plant filter sent to GET /products — admins/inventory managers may use "all". */
export function productListShopId(
  user: AuthUser | null | undefined,
  listShopFilter: string,
): string | undefined {
  if (isShopOnlyUser(user)) {
    return user!.shopId!;
  }
  return listShopFilter === 'all' ? undefined : listShopFilter;
}

/**
 * Which plant a plant-filtered list (purchase orders…) shows. Store-level roles are held to
 * their own plant, as the API enforces; everyone else may switch plants, and their home
 * plant is only the default. Pass the result to resolvePreferredOrgId.
 */
export function listPlantSelection(
  user: AuthUser | null | undefined,
  chosenShopId?: string | null,
): { locked: boolean; lockedShopId: string | null; preferredShopId: string } {
  const locked = isShopOnlyUser(user) && Boolean(user?.shopId);
  return {
    locked,
    lockedShopId: locked ? user?.shopId ?? null : null,
    preferredShopId: locked ? '' : chosenShopId || user?.shopId || '',
  };
}
