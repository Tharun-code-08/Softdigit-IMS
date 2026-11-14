import { Prisma } from '@prisma/client';
import type { VoucherLine } from '../accounting/posting/document-voucher.service';

/**
 * Ledger lines for opening stock an import put on the stock ledger: Dr Stock In
 * Hand / Cr Stock Adjustment per shop, at the values the stock ledger recorded.
 * A rollback posts the mirror image (or reverses this voucher).
 */
export function importedStockLines(entries: { shopId: string; value: Prisma.Decimal.Value | null }[]): VoucherLine[] {
  const byShop = new Map<string, Prisma.Decimal>();
  for (const e of entries) byShop.set(e.shopId, (byShop.get(e.shopId) ?? new Prisma.Decimal(0)).add(new Prisma.Decimal(e.value ?? 0)));
  return [...byShop.entries()].flatMap(([shopId, value]) => [
    { key: 'stock_in_hand' as const, shopId, amount: value },
    { key: 'stock_adjustment' as const, shopId, amount: value.neg() },
  ]);
}
