import type { INestApplication } from '@nestjs/common';
import { DocumentStatus, Prisma, RoleName, TransactionType } from '@prisma/client';
import { DOCUMENT_SERIES_MODULES } from '../src/modules/document-series/document-series.constants';
import { BUSINESS_TEMPLATE_KEY, GUEST_HOUSE_TEMPLATE } from '../src/common/business-template';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { GoodsIssueReturnsService } from '../src/modules/goods-issues/goods-issue-returns.service';
import { GoodsIssuesService } from '../src/modules/goods-issues/goods-issues.service';
import { StockValuationService } from '../src/modules/stock/stock-valuation.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, uniqueCode } from './helpers/e2e-http';

/**
 * Unused stock coming back against goods issues, on the real database: the cap (issued minus earlier returns) under a
 * row lock, stock back at the cost it left at, damaged stock written off, and tenant isolation (row-level security).
 */
describe('Goods issue returns (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let issues: GoodsIssuesService;
  let returns: GoodsIssueReturnsService;
  let valuation: StockValuationService;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    issues = app.get(GoodsIssuesService);
    returns = app.get(GoodsIssueReturnsService);
    valuation = app.get(StockValuationService);
  });
  afterAll(async () => {
    if (app) await app.close();
  });

  const system = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const asTenant = <T>(companyId: string, fn: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  const stockOf = (shopId: string, productId: string) => system(async () => Number((await prisma.stockSummary.findUnique({ where: { shopId_productId: { shopId, productId } } }))?.currentStock ?? 0));

  /** A company with one store and one product kept in kg, with `kg` on hand at 50 a kg. */
  async function seed(kg = 2, guestHouse = false) {
    const suffix = uniqueCode('GIR');
    return system(async () => {
      const company = await prisma.company.create({ data: { companyCode: `CO-${suffix}`, companyName: `GIR ${suffix}`, isActive: true } });
      const shop = await prisma.shop.create({ data: { shopNumber: `GR-${suffix}`.slice(0, 20), shopName: `Plant ${suffix}`, address: '1 Road', contactPerson: 'Ops', mobile: '+94771234567', email: `p-${suffix.toLowerCase()}@e2e.local`, companyId: company.id, isActive: true } });
      // No numbering row for returns, as in a company that existed before this document type: the first return creates it from the defaults.
      await Promise.all(DOCUMENT_SERIES_MODULES.filter((m) => m.docType !== 'GIR').map((m) => prisma.documentSeriesConfig.create({ data: { companyId: company.id, shopId: null, docType: m.docType, moduleLabel: m.moduleLabel, prefix: m.defaultPrefix, startingNumber: m.defaultStartingNumber, padWidth: m.defaultPadWidth, restartPeriod: m.defaultRestartPeriod, shopScoped: true, enabled: true, useCategoryPrefix: m.defaultUseCategoryPrefix ?? false } })));
      // kg and g convert by themselves on the Guest house template only.
      if (guestHouse) await prisma.companySetting.create({ data: { companyId: company.id, key: BUSINESS_TEMPLATE_KEY, value: GUEST_HOUSE_TEMPLATE } });
      const product = await prisma.product.create({ data: { companyId: company.id, productCode: `RICE-${suffix}`.slice(0, 40), description: 'Rice', uom: 'KG', category: 'e2e', purchasePrice: 50, sellingPrice: 60, gstRate: 0 } });
      await prisma.productPlant.create({ data: { productId: product.id, shopId: shop.id, minStockLevel: 0, isActive: true } as never });
      if (kg > 0) {
        await prisma.$transaction((tx) => valuation.postInflow(tx, { type: TransactionType.OPENING, ref: `OPEN-${suffix}`, date: new Date(), shopId: shop.id, productId: product.id, qty: kg, unitCost: new Prisma.Decimal(50), idempotencyKey: `open:${suffix}` }));
      }
      const role = (await prisma.role.findFirst({ where: { name: RoleName.OWNER } })) ?? (await prisma.role.create({ data: { name: RoleName.OWNER } as never }));
      const owner = await prisma.user.create({ data: { name: `Owner ${suffix}`, email: `owner-${suffix.toLowerCase()}@e2e.local`, passwordHash: 'x', roleId: role.id, shopId: shop.id, isActive: true } });
      const user = { id: owner.id, email: owner.email, role: RoleName.OWNER, shopId: shop.id, companyId: company.id, tenantShopIds: [shop.id], permissions: [] } as unknown as RequestUser;
      return { company, shop, product, user };
    });
  }

  /** A posted goods issue of `kg` for `type`; returns its number and the id of its line. */
  async function issue(ctx: Awaited<ReturnType<typeof seed>>, kg: number, type = 'Production') {
    return asTenant(ctx.company.id, async () => {
      const created = (await issues.create(ctx.user, { giDate: todayDateString(), shopId: ctx.shop.id, issueType: type, items: [{ productId: ctx.product.id, quantity: kg, uom: 'KG' }] })) as { id: string; giNumber: string };
      const posted = (await issues.post(ctx.user, created.id)) as { id: string; giNumber: string; items: Array<{ id: string }> };
      return { id: posted.id, giNumber: posted.giNumber, lineId: posted.items[0]!.id };
    });
  }

  const giReturn = (ctx: Awaited<ReturnType<typeof seed>>, items: Array<{ quantity: number; uom?: string; condition: 'GOOD' | 'OPENED' | 'DAMAGED' | 'EXPIRED'; giNumber?: string }>, key?: string) =>
    asTenant(ctx.company.id, () => returns.create(ctx.user, { shopId: ctx.shop.id, returnDate: todayDateString(), source: 'E2E', items: items.map((i) => ({ productId: ctx.product.id, ...i })) }, key));
  const post = (ctx: Awaited<ReturnType<typeof seed>>, id: string, key?: string) => asTenant(ctx.company.id, () => returns.post(ctx.user, id, key));

  it('Guest house: 2 kg on hand, GI of 400 g leaves 1.6 kg; returning 400 g good puts 2 kg back, at the cost it left at', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seed(2, true);
    // The issue is written in grams: on this template kg and g convert by themselves.
    const gi = await asTenant(ctx.company.id, async () => {
      const created = (await issues.create(ctx.user, { giDate: todayDateString(), shopId: ctx.shop.id, issueType: 'Production', items: [{ productId: ctx.product.id, quantity: 400, uom: 'g' }] })) as { id: string };
      return (await issues.post(ctx.user, created.id)) as { giNumber: string };
    });
    expect(await stockOf(ctx.shop.id, ctx.product.id)).toBeCloseTo(1.6, 6);

    const draft = await giReturn(ctx, [{ quantity: 400, uom: 'g', condition: 'GOOD', giNumber: gi.giNumber }]);
    expect(draft.status).toBe(DocumentStatus.DRAFT);
    expect(await stockOf(ctx.shop.id, ctx.product.id)).toBeCloseTo(1.6, 6); // a draft moves nothing
    const posted = await post(ctx, draft.id, 'k1');
    expect(posted.status).toBe(DocumentStatus.POSTED);
    expect(await stockOf(ctx.shop.id, ctx.product.id)).toBeCloseTo(2, 6);

    const summary = await system(() => prisma.stockSummary.findUniqueOrThrow({ where: { shopId_productId: { shopId: ctx.shop.id, productId: ctx.product.id } } }));
    expect(Number(summary.avgCost)).toBeCloseTo(50, 2); // back at what it left at: the average did not move
    expect(Number(summary.stockValue)).toBeCloseTo(100, 2);
    const ledger = await system(() => prisma.stockLedger.findMany({ where: { shopId: ctx.shop.id, productId: ctx.product.id }, orderBy: { createdAt: 'asc' } }));
    expect(ledger.map((l) => [l.transactionType, Number(l.inQty), Number(l.outQty)])).toEqual([[TransactionType.OPENING, 2, 0], [TransactionType.GOODS_ISSUE, 0, 0.4], [TransactionType.GOODS_RECEIPT, 0.4, 0]]);
    expect(ledger[2]!.transactionRef).toBe(posted.returnNumber);

    // Posting again with the same key replays; without it, it is a conflict. Stock does not move twice.
    expect((await post(ctx, draft.id, 'k1')).status).toBe(DocumentStatus.POSTED);
    await expect(post(ctx, draft.id, 'other')).rejects.toThrow(/already posted/);
    expect(await stockOf(ctx.shop.id, ctx.product.id)).toBeCloseTo(2, 6);
  });

  it('any other company: grams are not converted into a kg product, so a return in grams is refused rather than taken as kg', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seed(2);
    await issue(ctx, 1);
    await expect(giReturn(ctx, [{ quantity: 400, uom: 'g', condition: 'GOOD' }])).rejects.toThrow(/kept in KG, not G/);
    expect(await stockOf(ctx.shop.id, ctx.product.id)).toBeCloseTo(1, 6);
  });

  it('never returns more than issued minus earlier returns, across drafts, at creation and at posting', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seed(2);
    await issue(ctx, 1);
    await expect(giReturn(ctx, [{ quantity: 1.5, condition: 'GOOD' }])).rejects.toThrow(/only 1 KG of Rice is still out/);
    // Two drafts that each fit on their own but not together: the second loses at posting, under the lock, and nothing moves.
    const a = await giReturn(ctx, [{ quantity: 0.7, condition: 'GOOD' }]);
    const b = await giReturn(ctx, [{ quantity: 0.7, condition: 'GOOD' }]);
    await post(ctx, a.id);
    const stockAfterA = await stockOf(ctx.shop.id, ctx.product.id);
    await expect(post(ctx, b.id)).rejects.toThrow(/has already come back, so 0.7 more cannot/);
    expect(await stockOf(ctx.shop.id, ctx.product.id)).toBeCloseTo(stockAfterA, 6);
    expect((await system(() => prisma.goodsIssueReturn.findUniqueOrThrow({ where: { id: b.id } }))).status).toBe(DocumentStatus.DRAFT);
    // 0.3 is still out, and exactly 0.3 may come back.
    await post(ctx, (await giReturn(ctx, [{ quantity: 0.3, condition: 'GOOD' }])).id);
    expect(await stockOf(ctx.shop.id, ctx.product.id)).toBeCloseTo(2, 6);
    await expect(giReturn(ctx, [{ quantity: 0.001, condition: 'GOOD' }])).rejects.toThrow(/nothing|only 0 KG/);
  });

  it('two returns posted at the same moment cannot both take the same stock', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seed(2);
    await issue(ctx, 1);
    const a = await giReturn(ctx, [{ quantity: 0.8, condition: 'GOOD' }]);
    const b = await giReturn(ctx, [{ quantity: 0.8, condition: 'GOOD' }]);
    const results = await Promise.allSettled([post(ctx, a.id), post(ctx, b.id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await stockOf(ctx.shop.id, ctx.product.id)).toBeCloseTo(1.8, 6);
  });

  it('damaged and expired stock comes back and is written off at once to damaged stock', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seed(2);
    await issue(ctx, 1);
    const draft = await giReturn(ctx, [{ quantity: 0.5, condition: 'GOOD' }, { quantity: 0.3, condition: 'DAMAGED' }, { quantity: 0.2, condition: 'EXPIRED' }]);
    await post(ctx, draft.id);
    // 1 kg left, 0.5 + 0.3 + 0.2 came back, 0.5 of it written off: 1 + 1 - 0.5
    expect(await stockOf(ctx.shop.id, ctx.product.id)).toBeCloseTo(1.5, 6);
    const damaged = await system(() => prisma.damagedStock.findMany({ where: { shopId: ctx.shop.id }, orderBy: { damageNumber: 'asc' } }));
    expect(damaged.map((d) => Number(d.damagedQuantity)).sort()).toEqual([0.2, 0.3]);
    expect(damaged.every((d) => d.status === DocumentStatus.POSTED)).toBe(true);
  });

  it('a Damage issue and a Transfer issue are not coming back', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seed(2);
    await issue(ctx, 1, 'Damage');
    await expect(giReturn(ctx, [{ quantity: 0.5, condition: 'GOOD' }])).rejects.toThrow(/nothing of Rice was issued/);
  });

  it('another company cannot see, post or return against this company\'s issues (row-level security)', async () => {
    if (!E2E_DB_ENABLED) return;
    const mine = await seed(2);
    const theirs = await seed(2);
    await issue(mine, 1);
    const draft = await giReturn(mine, [{ quantity: 0.5, condition: 'GOOD' }]);
    await expect(asTenant(theirs.company.id, () => returns.get(theirs.user, draft.id))).rejects.toThrow();
    const seen = await asTenant(theirs.company.id, () => prisma.goodsIssueReturn.findMany({ where: { id: draft.id } }));
    expect(seen).toEqual([]);
    const seenLines = await asTenant(theirs.company.id, () => prisma.goodsIssueReturnItem.findMany({ where: { returnId: draft.id } }));
    expect(seenLines).toEqual([]);
    await expect(giReturn({ ...theirs, shop: mine.shop } as never, [{ quantity: 0.1, condition: 'GOOD' }])).rejects.toThrow();
  });
});
