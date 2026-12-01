import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { useMobileConfig } from '@/hooks/use-mobile-config';

/** Whether serial numbers are switched on here (the serials module, plan and config). */
export function useSerialsOn(): boolean {
  return useMobileConfig().data?.modules?.serials?.usable === true;
}

/** The serials of a product in stock at a shop (GET serial-numbers), for picking what goes out. */
export function useSerialsInStock(productId: string | undefined, shopId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['serial-numbers', 'in-stock', productId, shopId],
    queryFn: async () => {
      const rows = unwrapData<{ serial: string }[] | { data?: { serial: string }[] }>(
        (await api.get('/serial-numbers', { params: { status: 'IN_STOCK', product_id: productId, shop_id: shopId, take: 500 } })).data,
      );
      const list = Array.isArray(rows) ? rows : (rows.data ?? []);
      return list.map((r) => r.serial);
    },
    enabled: enabled && !!productId && !!shopId,
    staleTime: 15_000,
  });
}
