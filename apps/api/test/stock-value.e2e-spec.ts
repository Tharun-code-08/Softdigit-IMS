import type { INestApplication } from '@nestjs/common';
import { CostingMethod, Prisma, TransactionType } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { StockValuationService } from '../src/modules/stock/stock-valuation.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const D = (v: string | number) => new Prisma.Decimal(v);

/**
 * stock_summary.stock_value is the book value of stock on hand (accounting
 * roadmap slice 0.2). It must always equal the signed sum of the ledger rows'
 * values, and reach exactly zero when the quantity does, so a GL stock
 * account built from those rows agrees with it to the paisa.
 */
describe('Running stock value (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let valuation: StockValuationService;
  jest.setTimeout(90_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    valuation = app.get(StockValuationService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const asCompany = <T>(companyId: string, work: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());

  async function snapshot(companyId: string, shopId: string, productId: string) {
    return asCompany(companyId, async () => {
      const summary = await prisma.stockSummary.findUniqueOrThrow({ where: { shopId_productId: { shopId, productId } } });
      const rows = await prisma.stockLedger.findMany({ where: { shopId, productId } });
      const ledgerValue = rows.reduce(
        (sum, row) => (row.inQty.gt(0) ? sum.add(row.value ?? 0) : sum.sub(row.value ?? 0)),
        D(0),
      );
      return { qty: summary.currentStock, stockValue: summary.stockValue, ledgerValue };
    });
  }

  async function runScenario(method: CostingMethod) {
    const ctx = await seedWorkflowMasterData(app);
    await TenantContext.runWithSystemAccess(() =>
      prisma.shop.update({ where: { id: ctx.shopId }, data: { costingMethod: method } }),
    );
    let n = 0;
    const move = (kind: 'in' | 'out', qty: number, unitCost?: string) =>
      asCompany(ctx.companyId, () =>
        prisma.$transaction(async (tx) => {
          n += 1;
          const base = {
            type: kind === 'in' ? TransactionType.GOODS_RECEIPT : TransactionType.GOODS_ISSUE,
            ref: `SV-${method}-${n}`,
            date: new Date(),
            shopId: ctx.shopId,
            productId: ctx.productId,
            qty,
            method,
            idempotencyKey: `stock-value-e2e:${ctx.shopId}:${n}`,
            userId: ctx.user.id,
          };
          return kind === 'in'
            ? valuation.postInflow(tx, { ...base, unitCost: D(unitCost!) })
            : valuation.postOutflow(tx, base);
        }),
      );

    // 1 @ 10.00 and 2 @ 10.01: the average 10.0067 cannot be split evenly.
    await move('in', 1, '10.00');
    await move('in', 2, '10.01');
    let s = await snapshot(ctx.companyId, ctx.shopId, ctx.productId);
    expect(s.stockValue.toFixed(2)).toBe('30.02');
    expect(s.stockValue.toFixed(2)).toBe(s.ledgerValue.toFixed(2));

    for (let i = 0; i < 3; i += 1) {
      await move('out', 1);
      s = await snapshot(ctx.companyId, ctx.shopId, ctx.productId);
      expect(s.stockValue.toFixed(2)).toBe(s.ledgerValue.toFixed(2));
    }
    // Empty stock carries no value: nothing is left behind by rounding.
    expect(s.qty.toString()).toBe('0');
    expect(s.stockValue.toFixed(2)).toBe('0.00');
    expect(s.ledgerValue.toFixed(2)).toBe('0.00');
    return ctx;
  }

  it('AVERAGE: stock value equals the ledger sum after every movement and is zero when stock is', async () => {
    if (!E2E_DB_ENABLED) return;
    await runScenario(CostingMethod.AVERAGE);
  });

  it('FIFO: stock value equals the ledger sum after every movement and is zero when stock is', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await runScenario(CostingMethod.FIFO);
    const layers = await asCompany(ctx.companyId, () =>
      prisma.costLayer.findMany({ where: { shopId: ctx.shopId, productId: ctx.productId } }),
    );
    expect(layers.every((layer) => layer.qtyRemaining.eq(0))).toBe(true);
  });

  it('a replayed outflow neither moves stock nor value again', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const base = {
      date: new Date(),
      shopId: ctx.shopId,
      productId: ctx.productId,
      userId: ctx.user.id,
    };
    await asCompany(ctx.companyId, () =>
      prisma.$transaction((tx) =>
        valuation.postInflow(tx, { ...base, type: TransactionType.GOODS_RECEIPT, ref: 'SV-R-IN', qty: 4, unitCost: D('2.50'), idempotencyKey: `sv-replay-in:${ctx.shopId}` }),
      ),
    );
    const out = () =>
      asCompany(ctx.companyId, () =>
        prisma.$transaction((tx) =>
          valuation.postOutflow(tx, { ...base, type: TransactionType.GOODS_ISSUE, ref: 'SV-R-OUT', qty: 1, idempotencyKey: `sv-replay-out:${ctx.shopId}` }),
        ),
      );
    const first = await out();
    const second = await out();
    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    const s = await snapshot(ctx.companyId, ctx.shopId, ctx.productId);
    expect(s.qty.toString()).toBe('3');
    expect(s.stockValue.toFixed(2)).toBe('7.50');
    expect(s.ledgerValue.toFixed(2)).toBe('7.50');
  });
});
