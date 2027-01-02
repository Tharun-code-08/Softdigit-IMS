import { MaterialRequestStatus, Prisma } from '@prisma/client';
import { businessDate, DEFAULT_TIME_ZONE } from '../utils/business-date';
import { orderProgressSql } from './order-progress';

/**
 * How long an order counts as on the way, by its date, a draft too. What has not come by then does not come any more:
 * the supplier never sent the rest, the draft was forgotten, or the goods were entered without the order. An order that
 * is received in part cannot be closed, so without an end it would keep its products from being ordered again for ever.
 *
 * It is about ordering again. The order itself goes on waiting for its goods: on its page, in the list of orders and on
 * the dashboard. The website's reorder report names the 90 days too.
 */
export const ON_THE_WAY_DAYS = 90;
const DAY_MS = 86_400_000;

/** Material requests still on their way: what stands on one of these isn't asked for again. */
const OPEN_REQUEST: MaterialRequestStatus[] = [MaterialRequestStatus.DRAFT, MaterialRequestStatus.PENDING_APPROVAL, MaterialRequestStatus.APPROVED];

/** What a shop will get of a product, or has asked for. */
export type OnTheWay = {
  /** Ordered and still to come, on draft and confirmed purchase orders of the last ON_THE_WAY_DAYS days. */
  onOrder: Prisma.Decimal;
  /** How much of it stands on orders that are only a draft. */
  onDraftOrder: Prisma.Decimal;
  /** Asked for on open material requests, and not ordered yet. */
  requested: Prisma.Decimal;
  /** The product stands on an open material request, also when all of its line is ordered. */
  isRequested: boolean;
};

export type LastOrdered = {
  /** `id` is null when the order names a supplier who is not (any more) in the list of suppliers. */
  supplier: { id: string | null; name: string };
  /** For one stock unit, as it stands on the order. */
  rate: Prisma.Decimal;
};

const ZERO = new Prisma.Decimal(0);
const keyOf = (productId: string, shopId: string) => `${productId}:${shopId}`;

/** What is left to order of what the reorder report suggests, in whole units as the suggestion is. Its `onOrder` has draft orders in it too. */
export const leftToOrder = ({ suggestedOrderQty, onOrder = 0 }: { suggestedOrderQty: number; onOrder?: number }): number => Math.max(0, Math.ceil(suggestedOrderQty - onOrder));

/** What is ordered and what is asked for, for each of these products in each of these shops. */
export async function goodsOnTheWay(
  db: Pick<Prisma.TransactionClient, '$queryRaw' | 'materialRequestItem'>,
  shopIds: readonly string[],
  productIds: readonly string[],
  now = new Date(),
): Promise<(productId: string, shopId: string) => OnTheWay> {
  const found = new Map<string, OnTheWay>();
  const of = (productId: string, shopId: string): OnTheWay => found.get(keyOf(productId, shopId)) ?? { onOrder: ZERO, onDraftOrder: ZERO, requested: ZERO, isRequested: false };
  if (!shopIds.length || !productIds.length) return of;

  const since = new Date(businessDate(now, DEFAULT_TIME_ZONE).getTime() - ON_THE_WAY_DAYS * DAY_MS).toISOString().slice(0, 10);
  const orders = Prisma.sql`poh.status IN ('DRAFT', 'CONFIRMED') AND poh.po_date >= ${since}::date AND poh.shop_id = ANY(${[...shopIds]}::uuid[]) AND poi.product_id = ANY(${[...productIds]}::uuid[])`;
  const ordered = await db.$queryRaw<Array<{ shop_id: string; product_id: string; on_order: Prisma.Decimal; on_draft: Prisma.Decimal | null }>>(Prisma.sql`
    SELECT shop_id::text AS shop_id, product_id::text AS product_id,
           SUM(still_to_come) AS on_order, SUM(still_to_come) FILTER (WHERE status = 'DRAFT') AS on_draft
    FROM (${orderProgressSql(orders)}) progress
    GROUP BY shop_id, product_id
  `);
  for (const row of ordered) {
    found.set(keyOf(row.product_id, row.shop_id), { ...of(row.product_id, row.shop_id), onOrder: new Prisma.Decimal(row.on_order), onDraftOrder: new Prisma.Decimal(row.on_draft ?? 0) });
  }

  const asked = await db.materialRequestItem.findMany({
    where: { productId: { in: [...productIds] }, request: { status: { in: OPEN_REQUEST }, shopId: { in: [...shopIds] } } },
    select: { productId: true, quantity: true, orderedQuantity: true, request: { select: { shopId: true } } },
  });
  for (const line of asked) {
    const before = of(line.productId, line.request.shopId);
    const left = line.quantity.sub(line.orderedQuantity);
    found.set(keyOf(line.productId, line.request.shopId), { ...before, requested: left.gt(0) ? before.requested.add(left) : before.requested, isRequested: true });
  }
  return of;
}

/**
 * Who sold each of these products to each of these shops last, and for how much: from the newest confirmed order of
 * that shop. Orders from a one-time supplier are left out, as such a supplier is not ordered from again.
 */
export async function lastOrdered(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  shopIds: readonly string[],
  productIds: readonly string[],
): Promise<(productId: string, shopId: string) => LastOrdered | null> {
  if (!shopIds.length || !productIds.length) return () => null;
  const rows = await db.$queryRaw<Array<{ shop_id: string; product_id: string; supplier_id: string | null; supplier_name: string; rate: Prisma.Decimal }>>(Prisma.sql`
    SELECT DISTINCT ON (poh.shop_id, poi.product_id)
           poh.shop_id::text AS shop_id, poi.product_id::text AS product_id,
           s.id::text AS supplier_id, COALESCE(s.supplier_name, poh.supplier) AS supplier_name, poi.rate
    FROM purchase_order_items poi
    JOIN purchase_order_header poh ON poh.id = poi.po_header_id
    LEFT JOIN suppliers s ON s.id = poh.supplier_id AND s.deleted_at IS NULL
    WHERE poi.product_id = ANY(${[...productIds]}::uuid[]) AND poh.shop_id = ANY(${[...shopIds]}::uuid[])
      AND poh.status = 'CONFIRMED' AND poh.one_time_supplier_name IS NULL
    ORDER BY poh.shop_id, poi.product_id, poh.po_date DESC, poh.created_at DESC, poi.created_at DESC, poi.id
  `);
  const found = new Map(rows.map((row) => [keyOf(row.product_id, row.shop_id), { supplier: { id: row.supplier_id, name: row.supplier_name }, rate: new Prisma.Decimal(row.rate) }]));
  return (productId, shopId) => found.get(keyOf(productId, shopId)) ?? null;
}
