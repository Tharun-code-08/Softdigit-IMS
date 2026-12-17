import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { StockService } from '../src/modules/stock/stock.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, futureExpiryDateString, grLineItem, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type VoucherLine = { code: string; shopId: string | null; debit: string; credit: string };

/**
 * Stock documents post to the ledger (accounting roadmap Phase 2.1): nothing
 * for a company without active books; with active books every goods receipt,
 * transfer, damage, goods issue, stocktake and opening stock posts one
 * balanced voucher at the stock ledger's own value, so Stock In Hand per shop
 * equals the stock value per shop. Dates before the books start, and locked
 * periods, refuse the document.
 */
describe('Stock vouchers (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response, status: number): T => {
    if (res.status !== status) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const vouchers = (companyId: string) => asSystem(() => prisma.glVoucher.count({ where: { companyId } }));
  const voucherOf = async (companyId: string, sourceType: string, sourceId: string): Promise<VoucherLine[]> => {
    const v = await asSystem(() =>
      prisma.glVoucher.findFirst({ where: { companyId, sourceType, sourceId }, include: { entries: { include: { account: { select: { code: true } } } } } }),
    );
    if (!v) return [];
    return v.entries
      .map((e) => ({ code: e.account.code, shopId: e.shopId, debit: e.debit.toFixed(2), credit: e.credit.toFixed(2) }))
      .sort((a, b) => a.code.localeCompare(b.code) || Number(b.debit) - Number(a.debit));
  };

  const receive = async (ctx: WorkflowContext, quantity: number, rate: number, grDate = todayDateString()) => {
    const api = authed(app, ctx.token);
    return ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate,
        shopId: ctx.shopId,
        supplierName: 'Voucher Supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: rate })],
      }),
      201,
    ).id;
  };

  it('posts nothing for a company whose books are not active', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const gr = await receive(ctx, 5, 20);
    ok(await authed(app, ctx.token).post(`/api/v1/goods-receipts/${gr}/post`), 201);
    expect(await vouchers(ctx.companyId)).toBe(0);
  });

  it('posts a balanced voucher per stock document once the books are active, at the stock ledger value', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const tag = uniqueCode('SV');

    // Books: set up, PAN, a bank account, activate.
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    ok(await api.post('/api/v1/accounting/setup').send({}), 201);
    ok(await api.patch('/api/v1/accounting/settings').send({ pan: 'AAACW1234K' }), 200);
    const accounts = ok<{ id: string; templateKey: string | null }[]>(await api.get('/api/v1/accounting/accounts'), 200);
    const bankGroup = accounts.find((a) => a.templateKey === 'bank_accounts')!;
    ok(await api.post('/api/v1/accounting/accounts').send({ parentId: bankGroup.id, code: '1121', name: 'Bank', accountType: 'BANK' }), 201);
    const activated = ok<{ booksStartDate: string }>(await api.post('/api/v1/accounting/activate').send({}), 201);

    const A = ctx.shopId;
    const B = ok<{ id: string }>(
      await api.post('/api/v1/shops').send({
        shopNumber: `B-${tag}`.slice(0, 20),
        shopName: `Store B ${tag}`,
        address: 'B Market Street',
        contactPerson: 'Store B lead',
        mobile: '+919000000002',
        email: `store-b-${tag.toLowerCase()}@e2e.local`,
      }),
      201,
    ).id;

    // Goods receipt: 10 × 30 → Dr Stock In Hand (A) 300 / Cr Stock Received But Not Billed 300.
    const gr = await receive(ctx, 10, 30);
    ok(await api.post(`/api/v1/goods-receipts/${gr}/post`), 201);
    expect(await voucherOf(ctx.companyId, 'GOODS_RECEIPT', gr)).toEqual([
      { code: '1161', shopId: A, debit: '300.00', credit: '0.00' },
      { code: '2121', shopId: A, debit: '0.00', credit: '300.00' },
    ]);

    // Transfer 4 to B: stock moves between the shops at cost (120).
    const transfer = ok<{ id: string }>(
      await api.post('/api/v1/stock-transfers').send({ fromShopId: A, toShopId: B, transferDate: today, items: [{ productId: ctx.productId, quantity: 4, uom: 'PCS' }] }),
      201,
    ).id;
    ok(await api.post(`/api/v1/stock-transfers/${transfer}/post`), 201);
    expect(await voucherOf(ctx.companyId, 'STOCK_TRANSFER', transfer)).toEqual(
      expect.arrayContaining([
        { code: '1161', shopId: B, debit: '120.00', credit: '0.00' },
        { code: '1161', shopId: A, debit: '0.00', credit: '120.00' },
      ]),
    );

    // Damage 1 at B → Dr Stock Damage 30 / Cr Stock In Hand (B).
    const damage = ok<{ id: string }>(
      await api.post('/api/v1/damaged-stock').send({ damageDate: today, shopId: B, productId: ctx.productId, damagedQuantity: 1, reason: 'Water damage' }),
      201,
    ).id;
    ok(await api.post(`/api/v1/damaged-stock/${damage}/post`), 201);
    const damageVoucher = await voucherOf(ctx.companyId, 'DAMAGED_STOCK', damage);
    expect(damageVoucher).toEqual(expect.arrayContaining([{ code: '1161', shopId: B, debit: '0.00', credit: '30.00' }]));
    expect(damageVoucher.find((l) => l.debit === '30.00')?.shopId).toBe(B);

    // Goods issue of 2 for a sales order → Dr Cost of Goods Sold / Cr Stock In Hand (A), 60.
    const issue = ok<{ id: string }>(
      await api.post('/api/v1/goods-issues').send({ giDate: today, shopId: A, issueType: 'Sales Order', issueReason: 'Sales Order', items: [{ productId: ctx.productId, quantity: 2, uom: 'PCS' }] }),
      201,
    ).id;
    ok(await api.post(`/api/v1/goods-issues/${issue}/post`), 201);
    const cogs = accounts.find((a) => a.templateKey === 'cost_of_goods_sold')!;
    const issueVoucher = await asSystem(() => prisma.glEntry.findMany({ where: { companyId: ctx.companyId, voucher: { sourceType: 'GOODS_ISSUE', sourceId: issue } } }));
    expect(issueVoucher.find((e) => e.accountId === cogs.id)?.debit.toFixed(2)).toBe('60.00');

    // Stocktake at A: 4 left, counted 5 → a surplus of 1 at the average cost (30).
    const approver = await asSystem(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
      return prisma.user.create({
        data: { name: 'SV approver', email: `sv-approver-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash('E2eApprover@123', 4), roleId: role.id, shopId: A, isActive: true },
      });
    });
    const approverApi = authed(app, (await login(app, approver.email, 'E2eApprover@123')).accessToken);
    const session = ok<{ id: string; items: { id: string; expectedQty: string }[] }>(
      await api.post('/api/v1/stocktakes').send({ approvalAssigneeId: approver.id, productIds: [ctx.productId] }),
      201,
    );
    ok(await api.patch(`/api/v1/stocktakes/${session.id}/items/${session.items[0].id}`).send({ countedQty: Number(await asSystem(() => app.get(StockService).resolveBalance(prisma, A, ctx.productId))) + 1, varianceReason: 'found one' }), 200);
    ok(await api.post(`/api/v1/stocktakes/${session.id}/submit`), 201);
    ok(await approverApi.post(`/api/v1/stocktakes/${session.id}/approve`).send({ reasons: [{ itemId: session.items[0].id, reason: 'ENTRY_ERROR' }] }), 201);
    ok(await api.post(`/api/v1/stocktakes/${session.id}/post`), 201);
    expect(await voucherOf(ctx.companyId, 'STOCKTAKE', session.id)).toEqual(expect.arrayContaining([{ code: '1161', shopId: A, debit: '30.00', credit: '0.00' }]));

    // Opening stock on a new product (5 × 12) → Dr Stock In Hand / Cr Stock Adjustment.
    const created = ok<{ id: string }>(
      await api.post('/api/v1/products').send({
        productCode: `SV-${tag}`.slice(0, 40),
        description: 'Voucher widget',
        uom: 'PCS',
        category: 'e2e',
        purchasePrice: 12,
        sellingPrice: 20,
        plants: [{ shopId: A, openingStock: 5, minStockLevel: 0, batchNumber: `OB-${tag}`.slice(0, 40), expiryDate: futureExpiryDateString(1) }],
      }),
      201,
    );
    const openingMovement = await asSystem(() => prisma.stockLedger.findFirstOrThrow({ where: { productId: created.id, transactionType: 'OPENING' } }));
    expect(await voucherOf(ctx.companyId, 'STOCK_MOVEMENT', openingMovement.id)).toEqual(expect.arrayContaining([{ code: '1161', shopId: A, debit: '60.00', credit: '0.00' }]));

    // Stock In Hand per shop equals the stock ledger's value per shop, and the trial balance balances.
    const stockAccount = accounts.find((a) => a.templateKey === 'stock_in_hand')!;
    for (const shopId of [A, B]) {
      const gl = await asSystem(() => prisma.glEntry.aggregate({ where: { companyId: ctx.companyId, accountId: stockAccount.id, shopId }, _sum: { debit: true, credit: true } }));
      const stock = await asSystem(() => prisma.stockSummary.aggregate({ where: { shopId }, _sum: { stockValue: true } }));
      const glNet = Number(gl._sum.debit ?? 0) - Number(gl._sum.credit ?? 0);
      expect({ shopId, gl: glNet.toFixed(2) }).toEqual({ shopId, gl: Number(stock._sum.stockValue ?? 0).toFixed(2) });
    }
    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance'), 200).balanced).toBe(true);
    const posted = await vouchers(ctx.companyId);
    expect(posted).toBe(6);

    // Posting again posts nothing more.
    expect((await api.post(`/api/v1/goods-receipts/${gr}/post`)).status).toBeGreaterThanOrEqual(400);
    expect(await vouchers(ctx.companyId)).toBe(posted);

    // A receipt dated before the books start is refused, and nothing moves.
    const dayBefore = new Date(`${activated.booksStartDate}T00:00:00Z`);
    dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
    const early = await receive(ctx, 1, 30, dayBefore.toISOString().slice(0, 10));
    const refused = await api.post(`/api/v1/goods-receipts/${early}/post`);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain(`The books start on ${activated.booksStartDate}`);
    expect((await asSystem(() => prisma.goodsReceiptHeader.findUniqueOrThrow({ where: { id: early } }))).status).toBe('DRAFT');
    expect(await asSystem(() => prisma.stockLedger.count({ where: { transactionRef: { not: '' }, idempotencyKey: { startsWith: `gr:${early}:` } } }))).toBe(0);

    // A locked period refuses the document too; reopening lets it through.
    const years = ok<{ periods: { id: string; startDate: string; endDate: string }[] }[]>(await api.get('/api/v1/accounting/fiscal-years'), 200);
    const period = years.flatMap((y) => y.periods).find((p) => p.startDate.slice(0, 10) <= today && p.endDate.slice(0, 10) >= today)!;
    ok(await api.patch(`/api/v1/accounting/periods/${period.id}`).send({ status: 'LOCKED' }), 200);
    const late = await receive(ctx, 1, 30);
    expect((await api.post(`/api/v1/goods-receipts/${late}/post`)).status).toBe(409);
    ok(await api.patch(`/api/v1/accounting/periods/${period.id}`).send({ status: 'OPEN' }), 200);
    ok(await api.post(`/api/v1/goods-receipts/${late}/post`), 201);
    expect(await vouchers(ctx.companyId)).toBe(posted + 1);
  });
});
