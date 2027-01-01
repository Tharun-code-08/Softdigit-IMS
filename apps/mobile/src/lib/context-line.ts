/** The "company · shop" line under a main screen's title. Pure rules, tested in context-line.test.ts. */
import type { AuthUser } from '@/store/authStore';

export const ALL_SHOPS = 'All shops';

export function companyName(user: Pick<AuthUser, 'companyId' | 'workspaces'> | null | undefined): string | null {
  const list = user?.workspaces ?? [];
  const current = list.find((w) => w.companyId === user?.companyId) ?? list.find((w) => w.active);
  return current?.companyName || null;
}

/** The shop that the lists show: the one that somebody works in, all of them (`listShopId` ''), or the only one there is. Null while none is known. */
export function shopLabel(shops: readonly { id: string; shopName: string }[], listShopId: string): string | null {
  if (shops.length < 2) return shops[0]?.shopName ?? null;
  return listShopId ? (shops.find(({ id }) => id === listShopId)?.shopName ?? null) : ALL_SHOPS;
}

export function contextLine(company: string | null, shop: string | null): string {
  return [company, shop].filter(Boolean).join(' · ');
}
