import { formatCurrency } from '@/lib/format';
import type { Status } from '@/lib/kit/status';
import { knownStock, type Product } from '@/lib/product-record';
import { STOCK } from '@/lib/product-stock';
import { fieldsOf, figure, words } from '@/lib/report-page';
import { addQuantity } from '@/lib/scan-add';

/**
 * The products at or below their minimum, shop by shop, as Home counts them, and how much of each is still to be ordered. Quantities are in the stock unit: of an
 * order in boxes the server counts what is in them. Pure, tested in low-stock.test.ts.
 */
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
  /** How much is ordered at a time. Null: nobody has set it. */
  reorderQty: number | null;
  /** Ordered and still to come, also on orders that are only a draft. */
  onOrder: number;
  onDraftOrder: number;
  /** Asked for on a material request, and not ordered yet. */
  requested: number;
  /** Of the newest order. `id` is null for one who is not in the list of suppliers any more. */
  lastSupplier: { id: string | null; name: string } | null;
  /** For one of the stock unit, as it stands on that order: with GST where the prices of that one had it. */
  lastRate: number | null;
  /** Its place in the list, which `readReport` counts: a product can be low in two shops. */
  at: number;
};

const figureOrNull = (value: unknown): number | null => (value === null || value === undefined ? null : figure(value));

export function toLowStockRow(raw: unknown): LowStockRow {
  const row = fieldsOf(raw);
  const supplier = fieldsOf(row.last_supplier);
  return {
    productId: words(row.product_id), productCode: words(row.product_code), name: words(row.description), currentStock: figure(row.current_stock), minStockLevel: figure(row.min_stock_level),
    uom: words(row.uom), shopId: words(row.shop_id) || null, shopName: words(row.shop_name) || null,
    reorderQty: figureOrNull(row.reorder_qty), onOrder: figure(row.on_order), onDraftOrder: figure(row.on_draft_order), requested: figure(row.requested),
    lastSupplier: words(supplier.name) ? { id: words(supplier.id) || null, name: words(supplier.name) } : null, lastRate: figureOrNull(row.last_rate), at: 0,
  };
}

/** The same out of the product itself, where the server does not say what is on its way. A stock that the phone does not know counts as just enough, so that not the whole minimum is ordered. */
export function rowOfProduct(product: Product, shopId: string): LowStockRow {
  const shop = product.plants?.find((one) => one.shopId === shopId);
  const minStockLevel = shop?.minStockLevel ?? 0;
  return {
    productId: product.id, productCode: product.productCode, name: product.description, currentStock: knownStock(product, shopId) ?? minStockLevel, minStockLevel, uom: product.uom, shopId, shopName: null,
    reorderQty: shop?.reorderQty ?? null, onOrder: 0, onDraftOrder: 0, requested: 0, lastSupplier: null, lastRate: null, at: 0,
  };
}

/** What there is and what one goes by when ordering. */
export type Needed = Pick<LowStockRow, 'currentStock' | 'minStockLevel' | 'reorderQty' | 'onOrder' | 'requested'>;

/** On order or asked for. */
export const comingOf = ({ onOrder, requested }: Pick<Needed, 'onOrder' | 'requested'>): number => addQuantity(onOrder, requested);
/** In stock or coming. When this has grown, somebody has ordered since. */
export const coverOf = (row: Needed): number => addQuantity(row.currentStock, comingOf(row));

/**
 * How much is still to be ordered, with what is coming already taken for stock. Where somebody has set how much is ordered at a time, it is that, as long as it is at or
 * below its minimum: the rule of the nightly check of the server. Else it is what is missing up to the minimum. 0: enough is coming. Without anything on its way it is
 * at least 1, as a start to be changed.
 */
export function leftToOrder(row: Needed): number {
  const { minStockLevel, reorderQty } = row;
  const isComing = comingOf(row) > 0;
  const missing = addQuantity(minStockLevel, -coverOf(row));
  if (reorderQty !== null && reorderQty > 0) return missing >= 0 || !isComing ? reorderQty : 0;
  if (missing > 0) return missing;
  return isComing ? 0 : 1;
}

/** "8 BAG, minimum 10" */
export const lowStockText = ({ currentStock, minStockLevel, uom }: Pick<LowStockRow, 'currentStock' | 'minStockLevel' | 'uom'>): string => `${[currentStock, uom].filter((part) => part !== '').join(' ')}, minimum ${minStockLevel}`;

/** "20 on the way, 5 of it on a draft order, 8 asked for", or nothing. A draft can lie for weeks, so it is named. */
export function comingText({ onOrder, onDraftOrder, requested }: Pick<LowStockRow, 'onOrder' | 'onDraftOrder' | 'requested'>): string {
  const isAllDraft = onDraftOrder >= onOrder;
  return [
    onOrder > 0 ? (isAllDraft ? `${onOrder} on a draft order` : `${onOrder} on the way`) : null,
    onOrder > 0 && onDraftOrder > 0 && !isAllDraft ? `${onDraftOrder} of it on a draft order` : null,
    requested > 0 ? `${requested} asked for` : null,
  ].filter(Boolean).join(', ');
}

/** "last from Sri Traders at ₹210.00", or nothing. */
export const lastOrderText = ({ lastSupplier, lastRate }: Pick<LowStockRow, 'lastSupplier' | 'lastRate'>): string =>
  (lastSupplier ? `last from ${lastSupplier.name}${lastRate === null ? '' : ` at ${formatCurrency(lastRate)}`}` : '');

export const lowStockStatus = ({ currentStock }: Pick<LowStockRow, 'currentStock'>): Status => (currentStock <= 0 ? STOCK.out : STOCK.low);

/** The page, with the shop that the figure in front of it is of. '' for that of the lists. */
export const lowStockPage = (shopId = ''): string => `/low-stock${shopId ? `?shop=${shopId}` : ''}`;
