/**
 * Test double for StockValuationService, for unit specs of the services that
 * post stock. It forwards to the spec's existing StockService and
 * CostingService mocks, so a spec can keep asserting on
 * `stock.postMovementOnce` and `costing.recordOutflow` calls.
 *
 * Named `*.fake-spec.ts` so jest does not run it as a suite and the build
 * excludes it (tsconfig.build.json excludes `**\/*spec.ts`).
 */
import { Prisma } from '@prisma/client';

type Mocked = Record<string, jest.Mock | undefined>;

const ZERO = new Prisma.Decimal(0);

export function fakeStockValuation(stock: Mocked, costing?: Mocked, method = 'AVERAGE') {
  return {
    costingMethodFor: jest.fn().mockResolvedValue(method),
    postOutflow: jest.fn(async (tx: unknown, input: any) => {
      const { qty, method: inputMethod, ...base } = input;
      const quantity = new Prisma.Decimal(qty);
      const cost = (await costing?.recordOutflow?.(tx, {
        shopId: base.shopId,
        productId: base.productId,
        qty: quantity,
        method: inputMethod ?? method,
      })) ?? { totalCost: ZERO, unitCost: ZERO };
      const totalCost = cost.totalCost ?? quantity.mul(cost.unitCost ?? ZERO);
      // The ledger row the real service returns; a spec's postMovementOnce mock may return nothing.
      const movement =
        (await stock.postMovementOnce?.(tx, {
          ...base,
          inQty: 0,
          outQty: quantity,
          unitRate: cost.unitCost ?? ZERO,
          value: totalCost,
        })) ?? { id: 'fake-movement', value: totalCost };
      return { movement, totalCost, unitCost: cost.unitCost ?? ZERO, replayed: false };
    }),
    postInflow: jest.fn(async (tx: unknown, input: any) => {
      const { qty, method: inputMethod, unitCost, grId, ...base } = input;
      const quantity = new Prisma.Decimal(qty);
      const movement =
        (await stock.postMovementOnce?.(tx, {
          ...base,
          inQty: quantity,
          outQty: 0,
          unitRate: unitCost,
          value: quantity.mul(unitCost),
        })) ?? { id: 'fake-movement', value: quantity.mul(unitCost) };
      await costing?.recordInflow?.(tx, {
        shopId: base.shopId,
        productId: base.productId,
        qty: quantity,
        unitCost,
        method: inputMethod ?? method,
        grId,
      });
      return { movement, totalCost: quantity.mul(unitCost), unitCost, replayed: false };
    }),
  };
}
