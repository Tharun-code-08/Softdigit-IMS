import { CostingMethod, Prisma, TransactionType } from '@prisma/client';
import { roundMoney } from '../../common/utils/money';

/** A stock ledger row as the replay needs it. */
export type ReplayRow = {
  id: string;
  transactionType: TransactionType;
  transactionDate: Date;
  createdAt: Date;
  inQty: Prisma.Decimal;
  outQty: Prisma.Decimal;
  value: Prisma.Decimal | null;
};

export type ReplayLayer = { ledgerId: string; qty: Prisma.Decimal; unitCost: Prisma.Decimal };

export type ReplayResult = {
  /** The stock value after every movement, costed in date order. */
  value: Prisma.Decimal;
  qty: Prisma.Decimal;
  /** What each outflow should have cost, by ledger row id. */
  costs: Map<string, Prisma.Decimal>;
  /** FIFO only: the layers left, by the inflow row that made them. */
  layers: ReplayLayer[];
};

const ZERO = new Prisma.Decimal(0);
const START = '';

const moves = (r: ReplayRow) => !new Prisma.Decimal(r.inQty).eq(0) || !new Prisma.Decimal(r.outQty).eq(0);
const byCreated = (a: ReplayRow, b: ReplayRow) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);

/**
 * The order the movements are costed in: rows with a quantity by date (then by when they were posted). Earlier
 * revaluations are left out, since the replay works out the whole difference again. A value-only row (landed cost)
 * stays where it was posted: just after the quantity row posted before it, so it meets the stock it was split over.
 */
export function replayOrder(rows: ReplayRow[]): ReplayRow[] {
  const kept = rows.filter((r) => r.transactionType !== TransactionType.REVALUATION).sort(byCreated);
  const anchored = new Map<string, ReplayRow[]>();
  let last = START;
  for (const row of kept) {
    if (moves(row)) {
      last = row.id;
      continue;
    }
    anchored.set(last, [...(anchored.get(last) ?? []), row]);
  }
  const quantityRows = kept
    .filter(moves)
    .sort((a, b) => a.transactionDate.getTime() - b.transactionDate.getTime() || byCreated(a, b));
  const out: ReplayRow[] = [...(anchored.get(START) ?? [])];
  for (const row of quantityRows) out.push(row, ...(anchored.get(row.id) ?? []));
  return out;
}

/**
 * Costs a shop's movements of one product again, in date order (B3.6). Inflows and value-only rows keep the value
 * they were posted with; each outflow is costed as the costing engine does: a share of the book value (average) or
 * the oldest layers (FIFO), the outflow that empties the stock taking what is left. Transfers out keep their posted
 * cost, since the receiving shop took the goods in at it.
 */
export function replayCosts(rows: ReplayRow[], method: CostingMethod): ReplayResult {
  let qty = ZERO;
  let value = ZERO;
  const costs = new Map<string, Prisma.Decimal>();
  const layers: ReplayLayer[] = [];

  for (const row of replayOrder(rows)) {
    const inQty = new Prisma.Decimal(row.inQty);
    const outQty = new Prisma.Decimal(row.outQty);
    const posted = new Prisma.Decimal(row.value ?? 0);

    if (inQty.eq(0) && outQty.eq(0)) {
      // Value-only: added to the stock; for FIFO spread over the units still in the layers.
      const left = layers.reduce((a, l) => a.add(l.qty), ZERO);
      if (method === CostingMethod.FIFO && left.gt(0)) {
        const perUnit = posted.div(left);
        for (const l of layers) if (l.qty.gt(0)) l.unitCost = l.unitCost.add(perUnit);
      }
      value = value.add(posted);
      continue;
    }

    if (inQty.gt(0)) {
      value = value.add(posted);
      qty = qty.add(inQty);
      if (method === CostingMethod.FIFO) layers.push({ ledgerId: row.id, qty: inQty, unitCost: posted.div(inQty) });
    }
    if (outQty.gt(0)) {
      const transfer = row.transactionType === TransactionType.STOCK_TRANSFER_OUT;
      const empties = qty.gt(0) && outQty.gte(qty);
      let cost: Prisma.Decimal;
      if (method === CostingMethod.FIFO) {
        let remaining = outQty;
        let layered = ZERO;
        for (const l of layers) {
          if (remaining.lte(0)) break;
          const take = Prisma.Decimal.min(remaining, l.qty);
          if (take.lte(0)) continue;
          layered = layered.add(take.mul(l.unitCost));
          l.qty = l.qty.sub(take);
          remaining = remaining.sub(take);
        }
        cost = empties ? value : roundMoney(layered);
      } else if (empties) {
        cost = value;
      } else if (qty.gt(0)) {
        cost = roundMoney(value.mul(outQty).div(qty));
      } else {
        cost = ZERO;
      }
      if (cost.gt(value)) cost = Prisma.Decimal.max(value, ZERO);
      if (cost.lt(0)) cost = ZERO;
      if (transfer) cost = posted;
      costs.set(row.id, cost);
      value = value.sub(cost);
      qty = qty.sub(outQty);
    }
  }
  return { value: roundMoney(value), qty, costs, layers: layers.filter((l) => l.qty.gt(0)) };
}

/** The account an outflow's cost was charged to, which takes its share of the difference. */
export function repostAccount(type: TransactionType): 'stock_damage' | 'stock_adjustment' | 'cost_of_goods_sold' {
  if (type === TransactionType.DAMAGE) return 'stock_damage';
  if (type === TransactionType.ADJUSTMENT) return 'stock_adjustment';
  return 'cost_of_goods_sold';
}
