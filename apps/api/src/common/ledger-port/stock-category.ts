import { Prisma } from '@prisma/client';
import type { StockCategoryValue } from './ledger-port';

/** The value of one product's stock movement, as its stock ledger row recorded it. */
export interface StockProductValue {
  productId: string;
  value: Prisma.Decimal | null | undefined;
}

/**
 * How the value of the stock lines just moved splits by the product's category text (as the product carries it).
 * Inventory passes the values it just recorded, grouped by product; the books use the split to pick the stock
 * account for each category and take the rest with the default. Products with no category (or no row) land under
 * `null`. Deterministic: categories in name order, `null` last.
 */
export async function stockValuesByCategory(tx: Pick<Prisma.TransactionClient, 'product'>, values: StockProductValue[]): Promise<StockCategoryValue[]> {
  const ids = [...new Set(values.map((v) => v.productId))];
  if (!ids.length) return [];
  const products = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, category: true } });
  const categoryOf = new Map(products.map((p) => [p.id, p.category?.trim() ? p.category.trim() : null]));
  // Keyed by the category text; '' is "no category".
  const byCategory = new Map<string, Prisma.Decimal>();
  for (const v of values) {
    if (!v.value || v.value.eq(0)) continue;
    const key = categoryOf.get(v.productId) ?? '';
    byCategory.set(key, (byCategory.get(key) ?? new Prisma.Decimal(0)).add(new Prisma.Decimal(v.value)));
  }
  return [...byCategory]
    .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
    .map(([category, value]) => ({ category: category || null, value }));
}
