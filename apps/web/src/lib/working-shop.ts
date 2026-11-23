import type { AuthUser } from '@/store/authStore';

/**
 * The working shop (B6.1b): a person who may act in several shops picks one in the account menu.
 * It is what forms and lists default to (user.shopId here, X-Shop-Id to the API), never a permission:
 * the API still lets them act in every shop they may, and refuses the rest. Kept per person and
 * company in this browser; it falls back to the home shop whenever it is no longer one of theirs.
 */

const key = (userId: string, companyId: string | null | undefined) => `working-shop:${userId}:${companyId ?? 'none'}`;

export function readWorkingShop(userId: string, companyId: string | null | undefined): string | null {
  try {
    return window.localStorage.getItem(key(userId, companyId));
  } catch {
    return null;
  }
}

export function writeWorkingShop(userId: string, companyId: string | null | undefined, shopId: string | null): void {
  try {
    if (shopId) window.localStorage.setItem(key(userId, companyId), shopId);
    else window.localStorage.removeItem(key(userId, companyId));
  } catch {
    // Storage blocked: the choice lasts until the next reload.
  }
}

/**
 * The user as the app should see them: shopId is the working shop when one is chosen and still theirs,
 * else the home shop. homeShopId always keeps the home shop.
 */
export function applyWorkingShop(user: AuthUser, chosen: string | null = readWorkingShop(user.id, user.companyId)): AuthUser {
  const home = user.homeShopId !== undefined ? user.homeShopId : user.shopId;
  const shops = user.shops ?? [];
  const working = chosen && shops.some((s) => s.id === chosen) ? chosen : home;
  return { ...user, homeShopId: home, shopId: working };
}

/** The X-Shop-Id to send: the working shop when it differs from the home shop, else nothing. */
export function workingShopHeader(user: AuthUser | null | undefined): string | null {
  if (!user || !user.shopId || user.homeShopId === undefined) return null;
  return user.shopId !== user.homeShopId ? user.shopId : null;
}
