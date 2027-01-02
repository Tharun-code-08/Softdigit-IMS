import { Prisma, StockCountStatus, type StockCountItem, type StockCountSession } from '@prisma/client';

/** One number (or note, or serials) as a phone sends it, perhaps long after it was counted. */
export type CountedLine = {
  itemId: string;
  countedQty?: number;
  /** How long ago it was counted. A time would need a phone whose clock is right. */
  secondsAgo?: number;
  notes?: string;
  serialNumbers?: string[];
  /** Goods receipts and issues that the person had made before they counted: their goods were on the shelf, or gone from it. */
  after?: string[];
};

/**
 * What became of a line: saved; counted later by somebody else, whose number stays; to be counted again; not in the count any
 * more; refused for the reason given.
 */
export type LineEnd = 'saved' | 'older' | 'again' | 'gone' | 'refused';
export type LineProblem = { end: LineEnd; message: string };

export const MOST_LINES = 200;
/** Younger numbers are compared with the stock of now, as when somebody counts with a signal. */
const FRESH_SECONDS = 60;
const TOO_OLD_SECONDS = 7 * 86_400;
/** Older ones leave a line in the audit log. */
const LATE_SECONDS = 600;
const MOST_DECIMALS = 4;

export const isFresh = ({ secondsAgo = 0 }: CountedLine) => secondsAgo < FRESH_SECONDS;
export const isLate = ({ secondsAgo = 0 }: CountedLine) => secondsAgo > LATE_SECONDS;

/** When it was counted: never before the count was made. */
export const countedAt = ({ secondsAgo = 0 }: CountedLine, { createdAt }: Pick<StockCountSession, 'createdAt'>, now: Date) =>
  new Date(Math.max(createdAt.getTime(), now.getTime() - secondsAgo * 1000));

/** Why a line is not saved, before its number is compared with that of somebody else; null when nothing speaks against it. */
export function lineProblem(
  line: CountedLine,
  item: Pick<StockCountItem, 'recountRequired'> | undefined,
  count: Pick<StockCountSession, 'status' | 'rejectedAt'> & { isRecount: boolean },
  now: Date,
): LineProblem | null {
  if (!item) return { end: 'gone', message: 'No longer in this count' };
  if (line.countedQty === undefined && line.notes === undefined && line.serialNumbers === undefined) return { end: 'refused', message: 'Nothing to update' };
  if (count.isRecount && !item.recountRequired) return { end: 'refused', message: 'Only the lines sent back can be changed' };
  if (line.countedQty === undefined) return null;
  if (new Prisma.Decimal(line.countedQty).decimalPlaces() > MOST_DECIMALS) return { end: 'refused', message: `A quantity can have at most ${MOST_DECIMALS} decimals` };
  const { secondsAgo = 0 } = line;
  if (secondsAgo > TOO_OLD_SECONDS) return { end: 'again', message: 'Counted more than 7 days ago. Count this one again.' };
  if (count.status === StockCountStatus.REJECTED && count.rejectedAt && now.getTime() - secondsAgo * 1000 < count.rejectedAt.getTime()) {
    return { end: 'again', message: 'Counted before the count was sent back. Count this one again.' };
  }
  return null;
}

export type Figure = { expectedQty: Prisma.Decimal; unitCost: Prisma.Decimal };

/**
 * What the shop held of each product at a moment: what the ledger had written down by then. `after` names documents that count
 * as written down by then although they came later ("GOODS_RECEIPT:GR-7", see `documentsBefore`). One reading of the ledger for
 * all lines, without a lock: what moves now is later than every one of these moments. A product without any movement has what
 * its summary says, as in StockService.resolveBalance.
 */
export async function figuresAt(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  shopId: string,
  lines: ReadonlyArray<{ itemId: string; productId: string; at: Date; after: readonly string[] }>,
): Promise<Map<string, Figure>> {
  if (!lines.length) return new Map();
  const asked = JSON.stringify(lines.map(({ itemId, productId, at, after }) => ({ item_id: itemId, product_id: productId, moment: at.toISOString(), after_documents: after })));
  const rows = await tx.$queryRaw<Array<{ item_id: string; expected_qty: Prisma.Decimal; unit_cost: Prisma.Decimal }>>(Prisma.sql`
    SELECT asked.item_id::text AS item_id,
           CASE WHEN moved.movements > 0 THEN moved.qty ELSE COALESCE(m.current_stock, 0) END AS expected_qty,
           COALESCE(m.avg_cost, 0) AS unit_cost
    FROM jsonb_to_recordset(${asked}::jsonb) AS asked(item_id uuid, product_id uuid, moment timestamptz, after_documents text[])
    LEFT JOIN stock_summary m ON m.shop_id = ${shopId}::uuid AND m.product_id = asked.product_id
    CROSS JOIN LATERAL (
      SELECT COUNT(*) AS movements,
             COALESCE(SUM(l.in_qty - l.out_qty) FILTER (
               WHERE l.created_at <= asked.moment OR (l.transaction_type::text || ':' || l.transaction_ref) = ANY(asked.after_documents)
             ), 0) AS qty
      FROM stock_ledger l
      WHERE l.shop_id = ${shopId}::uuid AND l.product_id = asked.product_id
    ) moved
  `);
  return new Map(rows.map((row) => [row.item_id, { expectedQty: new Prisma.Decimal(row.expected_qty), unitCost: new Prisma.Decimal(row.unit_cost) }]));
}
