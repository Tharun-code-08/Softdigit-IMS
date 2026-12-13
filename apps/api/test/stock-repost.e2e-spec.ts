import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { StockRepostProcessor } from '../src/modules/stock/stock-repost.jobs';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Account = { id: string; templateKey: string | null };
type Repost = { id: string; status: string; fromDate: string; difference: string | null; product: { id: string } };
type HealthRun = { status: string; checks: { key: string; ok: boolean }[] };

const daysAgo = (n: number) => {
  const d = new Date(`${todayDateString()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

/**
 * B3.6: a movement posted dated before later ones queues a repost; the repost costs the shop's movements again in
 * date order and posts the difference as a REVALUATION row and a voucher dated the repost day, so Stock In Hand still
 * equals the stock value. Back-dated movements are refused in a locked period.
 */
describe('Stock repost after earlier-dated entries (e2e)', () => {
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

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  async function activateBooks(ctx: WorkflowContext, startDaysAgo: number) {
    const api = authed(app, ctx.token);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    ok(await api.post('/api/v1/accounting/setup').send({}));
    ok(await api.patch('/api/v1/accounting/settings').send({ pan: 'AAACW1234K' }));
    const accounts = ok<(Account & { code: string })[]>(await api.get('/api/v1/accounting/accounts'));
    const bankGroup = accounts.find((a) => a.templateKey === 'bank_accounts')!;
    ok(await api.post('/api/v1/accounting/accounts').send({ parentId: bankGroup.id, code: '1121', name: 'Bank', accountType: 'BANK' }));
    ok(await api.post('/api/v1/accounting/activate').send({}));
    // The books start earlier than today for this test, so earlier-dated documents post (D15's later option).
    await asSystem(() => prisma.accountingSettings.update({ where: { companyId: ctx.companyId }, data: { booksStartDate: new Date(`${daysAgo(startDaysAgo)}T00:00:00Z`) } }));
    return ok<Account[]>(await api.get('/api/v1/accounting/accounts'));
  }

  const receive = (ctx: WorkflowContext, date: string, quantity: number, rate: number) =>
    authed(app, ctx.token)
      .post('/api/v1/goods-receipts')
      .send({ grDate: date, shopId: ctx.shopId, supplierName: 'Repost Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: rate })] })
      .then((res) => ok<{ id: string }>(res).id)
      .then(async (id) => ({ id, posted: await authed(app, ctx.token).post(`/api/v1/goods-receipts/${id}/post`) }));
  const issue = async (ctx: WorkflowContext, date: string, quantity: number) => {
    const api = authed(app, ctx.token);
    const gi = ok<{ id: string }>(await api.post('/api/v1/goods-issues').send({ giDate: date, shopId: ctx.shopId, issueType: 'Sales Order', issueReason: 'Sales Order', items: [{ productId: ctx.productId, quantity, uom: 'PCS' }] })).id;
    ok(await api.post(`/api/v1/goods-issues/${gi}/post`));
  };
  const summary = (ctx: WorkflowContext) => asSystem(() => prisma.stockSummary.findUniqueOrThrow({ where: { shopId_productId: { shopId: ctx.shopId, productId: ctx.productId } } }));
  const balanceOf = async (ctx: WorkflowContext, accountId: string) => {
    const entries = await asSystem(() => prisma.glEntry.findMany({ where: { companyId: ctx.companyId, accountId, shopId: ctx.shopId }, select: { debit: true, credit: true } }));
    return entries.reduce((a, e) => a + Number(e.debit) - Number(e.credit), 0);
  };

  it('does not charge profit for stock that moved before the books went live', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    // All before the books: a receipt, an issue, then an earlier-dated receipt that queues a repost.
    expect((await receive(ctx, daysAgo(5), 10, 10)).posted.status).toBeLessThan(300);
    await issue(ctx, daysAgo(2), 5);
    expect((await receive(ctx, daysAgo(3), 10, 20)).posted.status).toBeLessThan(300);
    expect(ok<Repost[]>(await api.get('/api/v1/stock-reposts').query({ status: 'PENDING' }))).toHaveLength(1);

    const accounts = await activateBooks(ctx, 0);
    const account = (key: string) => accounts.find((a) => a.templateKey === key)!.id;
    expect(ok<{ done: number }>(await api.post('/api/v1/stock-reposts/run')).done).toBe(1);
    const [done] = ok<Repost[]>(await api.get('/api/v1/stock-reposts'));
    const difference = Number(done.difference);
    expect(difference).not.toBe(0);

    const entries = await asSystem(() => prisma.glEntry.findMany({ where: { companyId: ctx.companyId, voucher: { sourceType: 'STOCK_REPOST', sourceId: done.id } }, select: { accountId: true, debit: true, credit: true } }));
    const of = (id: string) => entries.filter((e) => e.accountId === id).reduce((a, e) => a + Number(e.debit) - Number(e.credit), 0);
    expect(of(account('stock_in_hand'))).toBeCloseTo(difference, 2);
    expect(of(account('temporary_opening'))).toBeCloseTo(-difference, 2);
    expect(of(account('cost_of_goods_sold'))).toBe(0);
  });

  it('revalues a later issue after an earlier-dated receipt, keeps Stock In Hand equal to the stock value, and refuses a locked period', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const accounts = await activateBooks(ctx, 60);
    const account = (key: string) => accounts.find((a) => a.templateKey === key)!.id;
    const startQty = Number((await summary(ctx).catch(() => null))?.currentStock ?? 0);

    // 10 at 10 five days ago; 5 issued two days ago (at 10 each); then 10 at 20 posted dated three days ago.
    expect((await receive(ctx, daysAgo(5), 10, 10)).posted.status).toBeLessThan(300);
    await issue(ctx, daysAgo(2), 5);
    expect(ok<Repost[]>(await api.get('/api/v1/stock-reposts').query({ status: 'PENDING' }))).toHaveLength(0);
    expect((await receive(ctx, daysAgo(3), 10, 20)).posted.status).toBeLessThan(300);

    const pending = ok<Repost[]>(await api.get('/api/v1/stock-reposts').query({ status: 'PENDING' }));
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ fromDate: daysAgo(3), product: { id: ctx.productId } });
    const valueBefore = Number((await summary(ctx)).stockValue);

    // The scheduled run picks it up (as the company).
    const ran = await app.get(StockRepostProcessor).runAll();
    expect(ran.done).toBeGreaterThanOrEqual(1);
    const [done] = ok<Repost[]>(await api.get('/api/v1/stock-reposts'));
    expect(done.status).toBe('DONE');
    const difference = Number(done.difference);
    if (startQty === 0) {
      // In date order the issue takes 5 of 20 worth 300: 75, not 50. The stock is 25 less: 225.
      expect(difference).toBe(-25);
      expect(Number((await summary(ctx)).stockValue)).toBe(225);
    }
    const after = await summary(ctx);
    expect(Number(after.stockValue)).toBeCloseTo(valueBefore + difference, 2);
    expect(Number(after.avgCost)).toBeCloseTo(Number(after.stockValue) / Number(after.currentStock), 3);

    // One REVALUATION row dated today; the earlier rows are untouched.
    const rows = await asSystem(() => prisma.stockLedger.findMany({ where: { shopId: ctx.shopId, productId: ctx.productId, transactionType: 'REVALUATION' } }));
    expect(rows).toHaveLength(1);
    expect(rows[0].transactionDate.toISOString().slice(0, 10)).toBe(todayDateString());
    expect(Number(rows[0].value)).toBeCloseTo(difference, 2);

    // The voucher moves the difference between Stock In Hand and Cost of Goods Sold.
    const entries = await asSystem(() => prisma.glEntry.findMany({ where: { companyId: ctx.companyId, voucher: { sourceType: 'STOCK_REPOST', sourceId: done.id } }, select: { accountId: true, debit: true, credit: true } }));
    const of = (id: string) => entries.filter((e) => e.accountId === id).reduce((a, e) => a + Number(e.debit) - Number(e.credit), 0);
    expect(of(account('stock_in_hand'))).toBeCloseTo(difference, 2);
    expect(of(account('cost_of_goods_sold'))).toBeCloseTo(-difference, 2);
    if (startQty === 0) expect(await balanceOf(ctx, account('stock_in_hand'))).toBeCloseTo(Number(after.stockValue), 2);
    const health = ok<HealthRun>(await api.post('/api/v1/accounting/health/run'));
    expect(health.checks.find((c) => c.key === 'stock_matches')?.ok).toBe(true);

    // Running again finds nothing; a movement in date order queues nothing.
    expect(ok<{ done: number }>(await api.post('/api/v1/stock-reposts/run')).done).toBe(0);
    await issue(ctx, todayDateString(), 1);
    expect(ok<Repost[]>(await api.get('/api/v1/stock-reposts').query({ status: 'PENDING' }))).toHaveLength(0);

    // Another earlier-dated receipt reposts again; the earlier revaluation is worked out again, not added twice.
    expect((await receive(ctx, daysAgo(4), 2, 30)).posted.status).toBeLessThan(300);
    expect(ok<{ done: number; revalued: number }>(await api.post('/api/v1/stock-reposts/run'))).toMatchObject({ done: 1 });
    const final = await summary(ctx);
    if (startQty === 0) {
      // In date order: 10@10, 2@30 (160, 12), 10@20 (360, 22), 5 out (81.82 → 278.18, 17), 1 out (16.36 → 261.82, 16).
      expect(Number(final.stockValue)).toBeCloseTo(261.82, 2);
      expect(await balanceOf(ctx, account('stock_in_hand'))).toBeCloseTo(261.82, 2);
    }
    expect(ok<HealthRun>(await api.post('/api/v1/accounting/health/run')).checks.find((c) => c.key === 'stock_matches')?.ok).toBe(true);

    // A back-dated receipt in a locked period is refused, and queues nothing.
    const lockedDay = daysAgo(40);
    const period = await asSystem(() => prisma.accountingPeriod.findFirst({ where: { companyId: ctx.companyId, startDate: { lte: new Date(`${lockedDay}T00:00:00Z`) }, endDate: { gte: new Date(`${lockedDay}T00:00:00Z`) } } }));
    if (period) {
      await asSystem(() => prisma.accountingPeriod.update({ where: { id: period.id }, data: { status: 'LOCKED' } }));
      const refused = (await receive(ctx, lockedDay, 1, 10)).posted;
      expect(refused.status).toBe(409);
      expect(ok<Repost[]>(await api.get('/api/v1/stock-reposts').query({ status: 'PENDING' }))).toHaveLength(0);
    }
  });
});
