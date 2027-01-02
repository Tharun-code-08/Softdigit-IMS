import { DocumentStatus, Prisma, ReturnStatus } from '@prisma/client';

/**
 * What of a purchase order has come: ordered, received, sent back and still to come, by product. Every page, list,
 * check and report asks here, so that they agree.
 *
 * - Received: the posted goods receipts of the order.
 * - Sent back: the supplier returns of the order whose goods have left the shop. They are still to come again.
 * - An order can name one product on several lines, and a receipt can split a product: so it is counted by product.
 *
 * `orderProgress` works it out from an order that was read with its papers, `orderProgressSql` is the same sum in SQL.
 * A change goes into both; orders-on-the-way.e2e-spec.ts compares them.
 */

type Quantity = Prisma.Decimal | number;
type Paper = { status: string; items?: ReadonlyArray<{ productId: string; quantity: Quantity }> };
type OrderLine = { productId: string; orderQty: Quantity };

/** An order as it is read: its lines, and the receipts and supplier returns that belong to it. */
export type OrderPapers = {
  items: readonly OrderLine[];
  goodsReceipts?: readonly Paper[];
  supplierReturns?: readonly Paper[];
};

export type ProductProgress = {
  ordered: Prisma.Decimal;
  received: Prisma.Decimal;
  sentBack: Prisma.Decimal;
  /** Received and not sent back. */
  kept: Prisma.Decimal;
  stillToCome: Prisma.Decimal;
};

/** How far a confirmed order has come. */
export type ReceiptState = 'CONFIRMED' | 'PARTIALLY_RECEIVED' | 'FULLY_RECEIVED';

/** An order in one of these still waits for goods. */
export const TO_RECEIVE: readonly ReceiptState[] = ['CONFIRMED', 'PARTIALLY_RECEIVED'];

/** A supplier return in one of these has left the shop. Before that its goods are still in stock. */
export const RETURN_HAS_LEFT: ReturnStatus[] = [ReturnStatus.POSTED, ReturnStatus.ACKNOWLEDGED, ReturnStatus.DONE];

const ZERO = new Prisma.Decimal(0);
const atLeastZero = (quantity: Prisma.Decimal) => (quantity.lt(0) ? ZERO : quantity);

function sumByProduct(lines: ReadonlyArray<{ productId: string; quantity: Quantity }>): Map<string, Prisma.Decimal> {
  const sums = new Map<string, Prisma.Decimal>();
  for (const { productId, quantity } of lines) sums.set(productId, (sums.get(productId) ?? ZERO).add(quantity));
  return sums;
}

/** What of each product on the order was ordered, came, went back and is still to come. */
export function orderProgress({ items, goodsReceipts = [], supplierReturns = [] }: OrderPapers): Map<string, ProductProgress> {
  const linesOf = (papers: readonly Paper[]) => papers.flatMap((paper) => paper.items ?? []);
  const received = sumByProduct(linesOf(goodsReceipts.filter((receipt) => receipt.status === DocumentStatus.POSTED)));
  const sentBack = sumByProduct(linesOf(supplierReturns.filter((ret) => RETURN_HAS_LEFT.includes(ret.status as ReturnStatus))));
  const progress = new Map<string, ProductProgress>();
  for (const [productId, ordered] of sumByProduct(items.map((line) => ({ productId: line.productId, quantity: line.orderQty })))) {
    const came = received.get(productId) ?? ZERO;
    const back = sentBack.get(productId) ?? ZERO;
    const kept = atLeastZero(came.sub(back));
    progress.set(productId, { ordered, received: came, sentBack: back, kept, stillToCome: atLeastZero(ordered.sub(kept)) });
  }
  return progress;
}

/** The state of a confirmed order. It is decided by product, so that two lines of one product count once. */
export function receiptState(progress: ReadonlyMap<string, ProductProgress>): ReceiptState {
  const products = [...progress.values()];
  if (products.every((product) => product.stillToCome.eq(0))) return 'FULLY_RECEIVED';
  return products.some((product) => product.kept.gt(0)) ? 'PARTIALLY_RECEIVED' : 'CONFIRMED';
}

/** What is still to come on each line. What came of a product fills its lines one after the other, the first line first. */
export function stillToComeByLine(lines: readonly OrderLine[], progress: ReadonlyMap<string, ProductProgress>): Prisma.Decimal[] {
  const toShareOut = new Map([...progress].map(([productId, product]) => [productId, product.kept]));
  return lines.map(({ productId, orderQty }) => {
    const ordered = new Prisma.Decimal(orderQty);
    const came = Prisma.Decimal.min(ordered, toShareOut.get(productId) ?? ZERO);
    toShareOut.set(productId, (toShareOut.get(productId) ?? ZERO).sub(came));
    return ordered.sub(came);
  });
}

/**
 * The same for an order as the purchase orders service gives it: its rows of `receiptProgress` stand in the order of its
 * lines. Without rows nothing has come yet.
 */
export function leftOnLines({ items, receiptProgress = [] }: { items: ReadonlyArray<{ orderQty: unknown }>; receiptProgress?: ReadonlyArray<{ remainingQty: unknown }> }): number[] {
  return items.map((item, index) => Number(receiptProgress.length ? (receiptProgress[index]?.remainingQty ?? 0) : item.orderQty));
}

/**
 * `orderProgress` in SQL: one row for each product of each order that `orders` picks, to be read from in brackets.
 * `orders` is a condition on `poh`, the order, and `poi`, its line. The columns: po_id, shop_id, status, product_id,
 * ordered, received, sent_back, kept, still_to_come.
 */
export function orderProgressSql(orders: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    WITH picked AS (
      SELECT poh.id AS po_id, poh.shop_id, poh.status::text AS status, poi.product_id, SUM(poi.order_qty) AS ordered
      FROM purchase_order_header poh
      JOIN purchase_order_items poi ON poi.po_header_id = poh.id
      WHERE ${orders}
      GROUP BY poh.id, poh.shop_id, poh.status, poi.product_id
    ), came AS (
      SELECT grh.purchase_order_id AS po_id, gri.product_id, SUM(gri.quantity) AS qty
      FROM goods_receipt_header grh
      JOIN goods_receipt_items gri ON gri.gr_header_id = grh.id
      WHERE grh.status = 'POSTED' AND grh.purchase_order_id IN (SELECT po_id FROM picked)
      GROUP BY grh.purchase_order_id, gri.product_id
    ), went_back AS (
      SELECT sr.purchase_order_id AS po_id, sri.product_id, SUM(sri.quantity) AS qty
      FROM supplier_returns sr
      JOIN supplier_return_items sri ON sri.return_id = sr.id
      WHERE sr.status::text IN (${Prisma.join(RETURN_HAS_LEFT)}) AND sr.purchase_order_id IN (SELECT po_id FROM picked)
      GROUP BY sr.purchase_order_id, sri.product_id
    ), counted AS (
      SELECT picked.*, COALESCE(came.qty, 0) AS received, COALESCE(went_back.qty, 0) AS sent_back,
             GREATEST(COALESCE(came.qty, 0) - COALESCE(went_back.qty, 0), 0) AS kept
      FROM picked
      LEFT JOIN came ON came.po_id = picked.po_id AND came.product_id = picked.product_id
      LEFT JOIN went_back ON went_back.po_id = picked.po_id AND went_back.product_id = picked.product_id
    )
    SELECT counted.*, GREATEST(ordered - kept, 0) AS still_to_come FROM counted`;
}

const confirmedIn = (shopIds?: readonly string[]) =>
  Prisma.sql`poh.status = 'CONFIRMED' ${shopIds ? Prisma.sql`AND poh.shop_id = ANY(${[...shopIds]}::uuid[])` : Prisma.empty}`;

/** The confirmed orders in one of these states, by `receiptState`: of these shops, or without `shopIds` of the whole company. */
export async function ordersInState(db: Pick<Prisma.TransactionClient, '$queryRaw'>, states: readonly ReceiptState[], shopIds?: readonly string[]): Promise<string[]> {
  const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT po_id::text AS id
    FROM (${orderProgressSql(confirmedIn(shopIds))}) progress
    GROUP BY po_id
    HAVING CASE WHEN bool_and(still_to_come = 0) THEN 'FULLY_RECEIVED'
                WHEN bool_or(kept > 0) THEN 'PARTIALLY_RECEIVED'
                ELSE 'CONFIRMED' END IN (${Prisma.join([...states])})
  `);
  return rows.map((row) => row.id);
}

/**
 * What the goods still to come on the orders that `orders` picks are worth, each line at its own price. What is left on a
 * line is the sum of `stillToComeByLine`: what came of a product fills its lines one after the other, the first line first.
 */
export async function valueToCome(db: Pick<Prisma.TransactionClient, '$queryRaw'>, orders: Prisma.Sql): Promise<number> {
  const rows = await db.$queryRaw<Array<{ value: string | null }>>(Prisma.sql`
    SELECT ROUND(SUM(line_value * LEAST(GREATEST(ordered_so_far - kept, 0), order_qty) / order_qty), 2)::text AS value
    FROM (
      SELECT poi.line_value, poi.order_qty, progress.kept,
             SUM(poi.order_qty) OVER (PARTITION BY poi.po_header_id, poi.product_id ORDER BY poi.created_at, poi.id) AS ordered_so_far
      FROM (${orderProgressSql(orders)}) progress
      JOIN purchase_order_items poi ON poi.po_header_id = progress.po_id AND poi.product_id = progress.product_id
    ) lines
    WHERE order_qty > 0
  `);
  return Number(rows[0]?.value ?? 0);
}

/** How many orders of these shops wait for goods: as many as `ordersInState` finds for TO_RECEIVE. */
export async function countOrdersToReceive(db: Pick<Prisma.TransactionClient, '$queryRaw'>, shopIds: readonly string[]): Promise<number> {
  const rows = await db.$queryRaw<Array<{ pending: number | null }>>(Prisma.sql`
    SELECT COUNT(DISTINCT po_id)::int AS pending
    FROM (${orderProgressSql(confirmedIn(shopIds))}) progress
    WHERE still_to_come > 0
  `);
  return Number(rows?.[0]?.pending ?? 0);
}
