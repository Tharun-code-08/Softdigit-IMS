import { useCallback, useMemo, useState } from 'react';
import { useProducts } from '@/hooks/use-products';

type Seen = { id: string; stockByShop?: Record<string, number>; currentStock?: number };
type Found = { shopId: string; stock: Readonly<Record<string, number>> };

/**
 * What a shop holds of its products, by their ids, for a form that warns by it. What the phone does not know stands nowhere in it. `note`: a product that
 * was picked is among them too, where its list says how much there is.
 */
export function useShopStock(shopId: string): { stock: ReadonlyMap<string, number>; note: (product: Seen) => void } {
  const query = useProducts({ shopId: shopId || undefined, isActive: true, limit: 500, page: 1 });
  const [found, setFound] = useState<Found>({ shopId, stock: {} });
  const stock = useMemo(() => {
    const known = new Map<string, number>();
    // What is on the phone can be days old: then it is unknown, and the server decides.
    if (!query.data || query.data.fromSaved) return known;
    for (const product of query.data.items) {
      const held = shopId ? product.stockByShop?.[shopId] : (product.totalStock ?? product.currentStock);
      if (held !== undefined) known.set(product.id, held);
    }
    if (found.shopId === shopId) for (const [id, held] of Object.entries(found.stock)) known.set(id, held);
    return known;
  }, [query.data, found, shopId]);
  const note = useCallback(({ id, stockByShop, currentStock }: Seen) => {
    const held = (shopId ? stockByShop?.[shopId] : undefined) ?? currentStock;
    if (held !== undefined) setFound((now) => ({ shopId, stock: { ...(now.shopId === shopId ? now.stock : {}), [id]: held } }));
  }, [shopId]);
  return { stock, note };
}
