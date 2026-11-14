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
      const { totalCost, unitCost } = await this.costing.recordOutflow(tx, {
        shopId: base.shopId,
        productId: base.productId,
        qty,
        method,
      });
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
