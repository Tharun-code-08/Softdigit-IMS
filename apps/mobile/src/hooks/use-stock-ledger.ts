import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { shopKey } from '@/lib/working-shop';
import { useAuthStore } from '@/store/authStore';
import { choiceOf, useWorkingShopStore } from '@/store/workingShopStore';

export type StockMovement = {
  id: string;
  transactionDate: string;
  transactionType: string;
  productCode: string;
  description: string;
  inQty: number;
  outQty: number;
  balanceQty: number;
  referenceNumber: string | null;
  /** Not from an older server, which answers about one shop without saying so. */
  shopName?: string;
};

type LedgerFilters = {
  productId?: string;
  shopId?: string;
  /** The movements of a product in every shop that the person may see. Without it and without a shop the server takes their own one. */
  allShops?: boolean;
  dateFrom?: string;
  dateTo?: string;
};

/** Stock movements from GET /reports/stock-ledger (requires report:view), the oldest first. */
export function useStockLedger(filters: LedgerFilters) {
  const user = useAuthStore((state) => state.user);
  const choice = useWorkingShopStore((state) => choiceOf(state, user));
  return useQuery({
    // Without a shop the answer hangs on the one that the person works in.
    queryKey: ['reports', 'stock-ledger', filters, filters.shopId ? null : shopKey(user, choice)],
    queryFn: async () => {
      const params: Record<string, string> = {};
      if (filters.productId) params.product_id = filters.productId;
      if (filters.shopId) params.shop_id = filters.shopId;
      else if (filters.allShops) params.all_shops = 'true';
      if (filters.dateFrom) params.date_from = filters.dateFrom;
      if (filters.dateTo) params.date_to = filters.dateTo;
      const res = await api.get('/reports/stock-ledger', { params });
      const rows = unwrapData(res.data);
      return (Array.isArray(rows) ? rows : []).map(
        (r: Record<string, unknown>): StockMovement => ({
          id: String(r.id ?? ''),
          transactionDate: String(r.transaction_date ?? ''),
          transactionType: String(r.transaction_type ?? ''),
          productCode: String(r.product_code ?? ''),
          description: String(r.description ?? ''),
          inQty: Number(r.in_qty ?? 0),
          outQty: Number(r.out_qty ?? 0),
          balanceQty: Number(r.balance_qty ?? 0),
          referenceNumber: (r.reference_number as string) ?? null,
          shopName: typeof r.shop_name === 'string' ? r.shop_name : undefined,
        }),
      );
    },
    enabled: !!(filters.productId || filters.shopId),
  });
}
