import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';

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

/** The open company's shops, as the server lists them. */
export async function fetchShops(timeout?: number): Promise<Shop[]> {
  const res = await api.get('/shops', timeout ? { timeout } : undefined);
  const payload = unwrapData<Shop[] | { data?: Shop[] }>(res.data);
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object' && Array.isArray((payload as { data?: Shop[] }).data)) {
    return (payload as { data: Shop[] }).data;
  }
  return [] as Shop[];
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
