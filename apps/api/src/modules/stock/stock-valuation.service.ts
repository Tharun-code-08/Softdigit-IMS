import { Injectable } from '@nestjs/common';
import { CostingMethod, Prisma, StockLedger } from '@prisma/client';
import { roundMoney } from '../../common/utils/money';
import { CostingService } from './costing.service';
import { PostMovementPayload, StockService, isUniqueViolation } from './stock.service';

type MovementBase = Omit<PostMovementPayload, 'inQty' | 'outQty' | 'unitRate' | 'value'>;

export type CostedOutflow = MovementBase & {
  qty: Prisma.Decimal | number;
  /** The shop's costing method; looked up when omitted. */
  method?: CostingMethod;
};

export type CostedInflow = MovementBase & {
  qty: Prisma.Decimal | number;
  unitCost: Prisma.Decimal;
  method?: CostingMethod;
  grId?: string;
};

export type CostedMovementResult = {
  movement: StockLedger;
  /** Cost that left (outflow) or entered (inflow) the shop's valuation. */
  totalCost: Prisma.Decimal;
  unitCost: Prisma.Decimal;
  /** True when the idempotency key already existed and nothing was costed again. */
  replayed: boolean;
};

const ZERO = new Prisma.Decimal(0);

/**
 * Posts a stock movement together with its cost, so every stock_ledger row
 * carries the value that entered or left the shop's valuation.
 *
 * Costing and the ledger insert run inside one savepoint. When the
 * idempotency key already exists, the savepoint is rolled back, which also
 * undoes any FIFO layers consumed, and the existing row is returned. A
 * replayed post therefore never consumes cost twice.
 */
@Injectable()
export class StockValuationService {
  constructor(
    private readonly stock: StockService,
    private readonly costing: CostingService,
  ) {}

  async costingMethodFor(tx: Prisma.TransactionClient, shopId: string): Promise<CostingMethod> {
    const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { costingMethod: true } });
    return shop?.costingMethod ?? CostingMethod.AVERAGE;
  }

  /** Stock leaves at the cost the costing engine consumes (average or FIFO layers). */
  async postOutflow(tx: Prisma.TransactionClient, input: CostedOutflow): Promise<CostedMovementResult> {
    const { qty: rawQty, method: rawMethod, ...base } = input;
    const qty = new Prisma.Decimal(rawQty);
    const method = rawMethod ?? (await this.costingMethodFor(tx, base.shopId));
    const key = base.idempotencyKey ?? `${base.type}:${base.ref}:${base.productId}:0:${qty.toString()}`;

    return this.inSavepoint(tx, key, async () => {
      const { totalCost, unitCost } = await this.outflowCost(tx, base.shopId, base.productId, qty, method);
      const movement = await this.stock.postMovement(tx, {
        ...base,
        idempotencyKey: key,
        inQty: 0,
        outQty: qty,
        unitRate: unitCost,
        value: totalCost,
      });
      return { movement, totalCost: roundMoney(totalCost), unitCost, replayed: false };
    });
  }

  /** Stock enters at `unitCost`, updating the average and, for FIFO shops, adding a layer. */
  async postInflow(tx: Prisma.TransactionClient, input: CostedInflow): Promise<CostedMovementResult> {
    const { qty: rawQty, method: rawMethod, unitCost, grId, ...base } = input;
    const qty = new Prisma.Decimal(rawQty);
    const method = rawMethod ?? (await this.costingMethodFor(tx, base.shopId));
    const key = base.idempotencyKey ?? `${base.type}:${base.ref}:${base.productId}:${qty.toString()}:0`;
    const totalCost = roundMoney(qty.mul(unitCost));

    return this.inSavepoint(tx, key, async () => {
      // The ledger row goes first: its trigger adds the quantity to
      // stock_summary, and recordInflow weights the average by it.
      const movement = await this.stock.postMovement(tx, {
        ...base,
        idempotencyKey: key,
        inQty: qty,
        outQty: 0,
        unitRate: unitCost,
        value: totalCost,
      });
      await this.costing.recordInflow(tx, {
        shopId: base.shopId,
        productId: base.productId,
        qty,
        unitCost,
        method,
        ledgerId: movement.id,
        grId,
      });
      return { movement, totalCost, unitCost, replayed: false };
    });
  }

  /**
   * What an outflow takes out of the shop's book value (stock_summary.stock_value).
   *
   * - AVERAGE: a proportional share of the book value, so the average never
   *   drifts from value ÷ quantity.
   * - FIFO: the cost of the layers consumed.
   * - Either way, the outflow that empties the stock takes whatever book value
   *   is left, so value reaches exactly zero with the quantity and rounding
   *   never accumulates.
   *
   * Takes the same per-(shop, product) advisory lock as the stock_ledger
   * trigger, so the balance and value read here cannot change before the
   * ledger row is inserted.
   */
  private async outflowCost(
    tx: Prisma.TransactionClient,
    shopId: string,
    productId: string,
    qty: Prisma.Decimal,
    method: CostingMethod,
  ): Promise<{ totalCost: Prisma.Decimal; unitCost: Prisma.Decimal }> {
    if (qty.lte(0)) return { totalCost: ZERO, unitCost: ZERO };
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${shopId}::text || ':' || ${productId}::text))`;
    const summary = await tx.stockSummary.findUnique({
      where: { shopId_productId: { shopId, productId } },
      select: { currentStock: true, stockValue: true },
    });
    const onHand = summary?.currentStock ?? ZERO;
    const bookValue = summary?.stockValue ?? ZERO;
    const emptiesStock = onHand.gt(0) && qty.gte(onHand);

    let totalCost: Prisma.Decimal;
    if (method === CostingMethod.FIFO) {
      const consumed = await this.costing.recordOutflow(tx, { shopId, productId, qty, method });
      totalCost = emptiesStock ? bookValue : roundMoney(consumed.totalCost);
    } else if (emptiesStock) {
      totalCost = bookValue;
    } else if (onHand.gt(0)) {
      totalCost = roundMoney(bookValue.mul(qty).div(onHand));
    } else {
      totalCost = ZERO;
    }
    // Never take out more than the book value holds, nor a negative amount.
    if (totalCost.gt(bookValue)) totalCost = Prisma.Decimal.max(bookValue, ZERO);
    if (totalCost.lt(0)) totalCost = ZERO;
    return { totalCost, unitCost: totalCost.div(qty) };
  }

  private async inSavepoint(
    tx: Prisma.TransactionClient,
    key: string,
    work: () => Promise<CostedMovementResult>,
  ): Promise<CostedMovementResult> {
    await tx.$executeRawUnsafe(`SAVEPOINT sp_costed_movement`);
    try {
      const result = await work();
      await tx.$executeRawUnsafe(`RELEASE SAVEPOINT sp_costed_movement`);
      return result;
    } catch (err) {
      await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT sp_costed_movement`);
      if (isUniqueViolation(err)) {
        const existing = await tx.stockLedger.findUnique({ where: { idempotencyKey: key } });
        if (existing) {
          return {
            movement: existing,
            totalCost: existing.value ?? ZERO,
            unitCost: existing.unitRate ?? ZERO,
            replayed: true,
          };
        }
      }
      throw err;
    }
  }
}
