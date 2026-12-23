import { Prisma } from '@prisma/client';
import { companyIsGuestHouse } from '../../common/business-template';
import { companyToday } from '../../common/utils/tenant-today';

type OrderedLine = { productId: string; rate: Prisma.Decimal; lineDescription?: string | null };

/**
 * Guest house template: keeps the lines of an order just confirmed whose rate differs from the product's purchase price,
 * with both prices. Rates and purchase prices are both per stock unit. Only a record: the product's price stays as it is.
 * Call it in the transaction that confirms the order. Returns how many were kept.
 */
export async function recordPriceUpdates(
  tx: Prisma.TransactionClient,
  order: { id: string; shopId: string; items: OrderedLine[] },
  by: { companyId: string; userId: string },
): Promise<number> {
  if (!order.items.length || !(await companyIsGuestHouse(tx, by.companyId))) return 0;
  const products = await tx.product.findMany({
    where: { id: { in: [...new Set(order.items.map((line) => line.productId))] }, companyId: by.companyId },
    select: { id: true, purchasePrice: true, category: true },
  });
  const byId = new Map(products.map((p) => [p.id, p]));
  const changed = order.items.flatMap((line) => {
    const product = byId.get(line.productId);
    // A described line (no product picked) sits on a shared "Service" product, which has no price of its own.
    if (!product || (line.lineDescription && product.category === 'Service')) return [];
    const newPrice = new Prisma.Decimal(line.rate).toDecimalPlaces(2);
    return newPrice.equals(product.purchasePrice) ? [] : [{ productId: product.id, oldPrice: product.purchasePrice, newPrice }];
  });
  if (!changed.length) return 0;
  const changedOn = await companyToday(tx, by.companyId);
  const { count } = await tx.productPriceUpdate.createMany({
    data: changed.map((row) => ({ ...row, companyId: by.companyId, shopId: order.shopId, poHeaderId: order.id, changedOn, createdById: by.userId })),
    // The same product twice at the same rate is one change.
    skipDuplicates: true,
  });
  return count;
}
