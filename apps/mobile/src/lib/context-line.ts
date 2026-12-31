/** The "company · shop" line under a main screen's title. Pure rules, tested in context-line.test.ts. */
import type { AuthUser } from '@/store/authStore';

export const ALL_SHOPS = 'All warehouses';

type ShopRow = { id: string; shopName: string; isActive: boolean };

export function companyName(user: Pick<AuthUser, 'companyId' | 'workspaces'> | null | undefined): string | null {
  const list = user?.workspaces ?? [];
  const current = list.find((w) => w.companyId === user?.companyId) ?? list.find((w) => w.active);
  return current?.companyName || null;
}

/**
 * The shop the screen is showing: the one picked on it, a shop person's own, the only one there is,
 * or all of them. Null while the shops have not loaded, so that nothing untrue is shown.
 */
export function shopLabel(user: Pick<AuthUser, 'role' | 'shopId' | 'shop'> | null | undefined, shops: readonly ShopRow[], picked?: string): string | null {
  const named = (id: string) => shops.find((s) => s.id === id)?.shopName ?? null;
  if (picked) return named(picked);
  if (user?.role === 'SHOP_USER' && user.shopId) return named(user.shopId) ?? user.shop?.shopName ?? null;
  const active = shops.filter((s) => s.isActive);
  if (active.length === 0) return null;
  return active.length === 1 ? active[0].shopName : ALL_SHOPS;
}

export function contextLine(company: string | null, shop: string | null): string {
  return [company, shop].filter(Boolean).join(' · ');
}
