/** How the stock of a product is said, on its page and in the list. Pure rules, tested in product-stock.test.ts. */
import type { Status } from '@/lib/kit/status';
import { knowsStock, stockStatus, type Product } from '@/lib/product-record';

/** How much there is of a product, against its minimum. */
export const STOCK: Record<ReturnType<typeof stockStatus>, Status> = {
  in: { label: 'In stock', tone: 'success' },
  low: { label: 'Low stock', tone: 'warning' },
  out: { label: 'Out of stock', tone: 'danger' },
};

/** A product that only groups its sizes or colours has no stock of its own. */
export function productStatuses(product: Product, shopId?: string): Status[] {
  return [
    ...(product.isActive ? [] : [{ label: 'Switched off', tone: 'default' as const }]),
    ...(product.isTemplate ? [{ label: 'Comes in sizes or colours', tone: 'info' as const }] : knowsStock(product) ? [STOCK[stockStatus(product, shopId)]] : []),
  ];
}

export type StockInShop = {
  shopId: string;
  stock: number;
  /** False: something is left of it in a shop that does not keep it any more. */
  isKept: boolean;
  low: number;
  most: number | null;
  reorder: number | null;
};

/** Every shop that keeps the product or still has some of it. */
export function shopStock({ plants = [], stockByShop = {} }: Product): StockInShop[] {
  const kept = plants.filter(({ isActive }) => isActive !== false);
  const left = Object.entries(stockByShop).filter(([shopId, stock]) => stock !== 0 && !kept.some((shop) => shop.shopId === shopId));
  return [
    ...kept.map(({ shopId, minStockLevel, maxStockLevel, reorderQty }) => ({ shopId, stock: stockByShop[shopId] ?? 0, isKept: true, low: minStockLevel, most: maxStockLevel ?? null, reorder: reorderQty ?? null })),
    ...left.map(([shopId, stock]) => ({ shopId, stock, isKept: false, low: 0, most: null, reorder: null })),
  ];
}

/** "Low-stock level 5 · maximum 50 · reorder 20", or nothing where none of them is set. */
export function shopStockText({ low, most, reorder }: StockInShop): string {
  const text = [low > 0 ? `low-stock level ${low}` : null, most === null ? null : `maximum ${most}`, reorder === null ? null : `reorder ${reorder}`].filter(Boolean).join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
