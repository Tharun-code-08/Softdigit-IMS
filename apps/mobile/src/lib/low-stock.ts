import type { Status } from '@/lib/kit/status';
import { STOCK } from '@/lib/product-stock';
import { fieldsOf, figure, words } from '@/lib/report-page';

/** The products at or below their minimum, shop by shop, as Home counts them. Pure, tested in low-stock.test.ts. */
export type LowStockRow = {
  productId: string;
  productCode: string;
  name: string;
  currentStock: number;
  minStockLevel: number;
  /** '' from an older server, which names no shop either. */
  uom: string;
  shopId: string | null;
  shopName: string | null;
  /** Its place in the list, which `readReport` counts: a product can be low in two shops. */
  at: number;
};

export function toLowStockRow(raw: unknown): LowStockRow {
  const row = fieldsOf(raw);
  return {
    productId: words(row.product_id), productCode: words(row.product_code), name: words(row.description), currentStock: figure(row.current_stock), minStockLevel: figure(row.min_stock_level),
    uom: words(row.uom), shopId: words(row.shop_id) || null, shopName: words(row.shop_name) || null, at: 0,
  };
}

/** "8 BAG, minimum 10" */
export const lowStockText = ({ currentStock, minStockLevel, uom }: Pick<LowStockRow, 'currentStock' | 'minStockLevel' | 'uom'>): string => `${[currentStock, uom].filter((part) => part !== '').join(' ')}, minimum ${minStockLevel}`;

export const lowStockStatus = ({ currentStock }: Pick<LowStockRow, 'currentStock'>): Status => (currentStock <= 0 ? STOCK.out : STOCK.low);

/** The page, with the shop that the figure in front of it is of. '' for that of the lists. */
export const lowStockPage = (shopId = ''): string => `/low-stock${shopId ? `?shop=${shopId}` : ''}`;
