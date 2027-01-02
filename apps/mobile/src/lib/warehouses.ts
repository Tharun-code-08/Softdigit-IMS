/** The warehouses, and what stands in one. Pure rules, tested in warehouses.test.ts. */
import type { Status } from '@/lib/kit/status';
import { STOCK } from '@/lib/product-stock';

/**
 * `listed`: every shop of the company, also those that are switched off. `allowed`: the open ones that the person may act in. Who may act
 * in all of them sees the switched-off ones too, as the stock of one is still looked up; anybody else only their own.
 */
export function warehousesOf<T extends { id: string; isActive: boolean }>(listed: readonly T[], allowed: readonly { id: string }[]): T[] {
  const isAllowed = ({ id }: T) => allowed.some((shop) => shop.id === id);
  return listed.every((shop) => !shop.isActive || isAllowed(shop)) ? [...listed] : listed.filter(isAllowed);
}

export const shopStatus = (isActive: boolean): Status => (isActive ? { label: 'Active', tone: 'success' } : { label: 'Switched off', tone: 'default' });

type Kept = { productCode: string; description: string; currentStock: number; minStockLevel: number };
/** At or under its low-stock level. Without one a product is never low. */
export const isLow = ({ currentStock, minStockLevel }: Pick<Kept, 'currentStock' | 'minStockLevel'>): boolean => minStockLevel > 0 && currentStock <= minStockLevel;
/** The word for a row that needs somebody to look at it, as the chips have it. Nothing for what there is enough of. */
export const levelOf = (row: Pick<Kept, 'currentStock' | 'minStockLevel'>): Status[] => (row.currentStock <= 0 ? [STOCK.out] : isLow(row) ? [STOCK.low] : []);
/** "120 products · 3 low on stock" */
export function stockText(rows: readonly Kept[]): string {
  const low = rows.filter(isLow).length;
  return [`${rows.length} product${rows.length === 1 ? '' : 's'}`, low > 0 ? `${low} low on stock` : null].filter(Boolean).join(' · ');
}
/** What the chips over the stock of a shop show: what is low, as `stockText` counts it, or what is gone. */
export type StockLevel = 'low' | 'out';
export const atLevel = <T extends Kept>(rows: readonly T[], level: StockLevel | undefined): T[] => rows.filter((row) => (level === 'low' ? isLow(row) : level === 'out' ? row.currentStock <= 0 : true));

/** The server sends all of it at once, so the phone looks for a product by itself. */
export function foundIn<T extends Kept>(rows: readonly T[], search = ''): T[] {
  const term = search.trim().toLowerCase();
  return rows.filter(({ productCode, description }) => `${productCode} ${description}`.toLowerCase().includes(term));
}
