import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { shopList } from '@/contracts/start';
import { checked } from '@/lib/answer-check';
import { nextPageAt, pageQuery, readPage, type ListPage, type PageAt } from '@/lib/paged';

export type Shop = {
  id: string;
  shopNumber: string;
  shopName: string;
  isActive: boolean;
  /** The plant's address and contact: the ship-to of a purchase order made for it. */
  address?: string | null;
  contactPerson?: string | null;
  mobile?: string | null;
  email?: string | null;
};

export const shopKeys = {
  all: ['shops'] as const,
  lists: () => [...shopKeys.all, 'list'] as const,
};

/** The server gives no more at once. */
const MOST_AT_ONCE = 100;

/** All shops of the open company, page after page, also those that are switched off or that this person may not act in. `timeout`: for each page. */
export async function fetchShops(timeout?: number): Promise<Shop[]> {
  const shops: Shop[] = [];
  const asked: PageAt[] = [];
  for (let at: PageAt | undefined = null; at !== undefined; ) {
    const res: { data: unknown } = await api.get('/shops', { params: { take: MOST_AT_ONCE, ...pageQuery(at) }, ...(timeout ? { timeout } : {}) });
    if (at === null) checked(shopList, res.data);
    const page: ListPage<Shop> = readPage(res.data, (raw) => raw as Shop, at);
    shops.push(...page.items);
    asked.push(at);
    at = nextPageAt(page, asked);
  }
  return shops;
}

export function useShops({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: shopKeys.lists(),
    enabled,
    queryFn: () => fetchShops(),
    staleTime: 120_000,
  });
}

/**
 * With only one active shop, chooses it: the shop chips are shown only when there is a choice, so without this
 * an owner seeing all warehouses could never pick one, and a shop kept in a draft that is no longer offered
 * could not be changed.
 */
export function useSoleShop(shops: readonly { id: string }[], current: string | undefined, choose: (shopId: string) => void): void {
  const sole = shops.length === 1 ? shops[0].id : '';
  useEffect(() => {
    if (sole && current !== sole) choose(sole);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sole, current]);
}
