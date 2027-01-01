import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { QUERY_STALE_TIME } from '@/lib/constants';

export type WarehouseStockRow = {
  productId: string;
  productCode: string;
  description: string;
  category: string;
  shopId: string;
  currentStock: number;
  minStockLevel: number;
};

/** Per-plant stock rows from GET /reports/inventory (requires report:view or stock:read). */
export function useWarehouseInventory(shopId: string) {
  return useQuery({
    queryKey: ['reports', 'inventory', shopId, false],
    queryFn: async () => {
      const rows = unwrapData((await api.get('/reports/inventory', { params: { shop_id: shopId } })).data);
      return (Array.isArray(rows) ? rows : []).map(
        (r: Record<string, unknown>): WarehouseStockRow => ({
          productId: String(r.product_id ?? ''),
          productCode: String(r.product_code ?? ''),
          description: String(r.description ?? ''),
          category: String(r.category ?? ''),
          shopId: String(r.shop_id ?? ''),
          currentStock: Number(r.current_stock ?? 0),
          minStockLevel: Number(r.min_stock_level ?? 0),
        }),
      );
    },
    enabled: !!shopId,
    staleTime: QUERY_STALE_TIME.lists,
  });
}
