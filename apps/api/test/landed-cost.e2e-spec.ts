import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Voucher = {
  id: string;
  voucherNumber: string;
  status: string;
  total: string;
  preview: { grItemId: string; amount: string; onHand: string; stockAmount: string; cogsAmount: string }[] | null;
  lines: { amount: string; stockAmount: string; cogsAmount: string }[];
};
type Account = { id: string; code: string; templateKey: string | null; accountType: string | null };

/**
 * B3.4a: landed cost. Charges spread over posted goods receipts go to the stock still on hand (its value and
 * average cost) and, for goods already sold, to Cost of Goods Sold, with a balanced voucher that keeps Stock In Hand
 * equal to the stock value.
 */
describe('Landed cost (e2e)', () => {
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

  async function activateBooks(ctx: WorkflowContext) {
    const api = authed(app, ctx.token);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    ok(await api.post('/api/v1/accounting/setup').send({}));
    ok(await api.patch('/api/v1/accounting/settings').send({ pan: 'AAACW1234K' }));
    const accounts = ok<Account[]>(await api.get('/api/v1/accounting/accounts'));
    const bankGroup = accounts.find((a) => a.templateKey === 'bank_accounts')!;
    ok(await api.post('/api/v1/accounting/accounts').send({ parentId: bankGroup.id, code: '1121', name: 'Bank', accountType: 'BANK' }));
    ok(await api.post('/api/v1/accounting/activate').send({}));
    return ok<Account[]>(await api.get('/api/v1/accounting/accounts'));
  }

  const receive = async (ctx: WorkflowContext, quantity: number, rate: number) => {
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'LC Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: rate })] }),
    ).id;
    ok(await api.post(`/api/v1/goods-receipts/${gr}/post`));
    return gr;
  };
  const issue = async (ctx: WorkflowContext, quantity: number) => {
    const api = authed(app, ctx.token);
    const gi = ok<{ id: string }>(await api.post('/api/v1/goods-issues').send({ giDate: todayDateString(), shopId: ctx.shopId, issueType: 'Sales Order', issueReason: 'Sales Order', items: [{ productId: ctx.productId, quantity, uom: 'PCS' }] })).id;
    ok(await api.post(`/api/v1/goods-issues/${gi}/post`));
  };
  const summary = (ctx: WorkflowContext) => asSystem(() => prisma.stockSummary.findUniqueOrThrow({ where: { shopId_productId: { shopId: ctx.shopId, productId: ctx.productId } } }));
  const stockInHand = async (ctx: WorkflowContext, accountId: string) => {
    const entries = await asSystem(() => prisma.glEntry.findMany({ where: { companyId: ctx.companyId, accountId, shopId: ctx.shopId }, select: { debit: true, credit: true } }));
    return entries.reduce((a, e) => a + Number(e.debit) - Number(e.credit), 0);
  };

  it('adds freight to stock still on hand and to Cost of Goods Sold for goods sold, keeping the books in step', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const accounts = await activateBooks(ctx);
    const code = (key: string) => accounts.find((a) => a.templateKey === key)!;
    const before = Number((await summary(ctx).catch(() => null))?.stockValue ?? 0);
    const beforeQty = Number((await summary(ctx).catch(() => null))?.currentStock ?? 0);

    // 10 received at 30 (300), 4 of them issued: 6 left.
    const gr = await receive(ctx, 10, 30);
    await issue(ctx, 4);
    const onHandBefore = Number((await summary(ctx)).currentStock);
    expect(onHandBefore).toBe(beforeQty + 6);

    // Freight 100 over the receipt: 6 of its 10 still on hand → 60 to stock, 40 to Cost of Goods Sold.
    const draft = ok<Voucher>(await api.post('/api/v1/landed-costs').send({ shopId: ctx.shopId, voucherDate: todayDateString(), receiptIds: [gr], charges: [{ description: 'Freight', amount: 100 }] }));
    expect(draft.voucherNumber).toMatch(/LCV/);
    if (beforeQty === 0) expect(draft.preview![0]).toMatchObject({ amount: '100', onHand: '6', stockAmount: '60', cogsAmount: '40' });
    const valueBefore = Number((await summary(ctx)).stockValue);

    const posted = ok<Voucher>(await api.post(`/api/v1/landed-costs/${draft.id}/post`));
    expect(posted.status).toBe('POSTED');
    const stockShare = Number(posted.lines[0].stockAmount);
    const cogsShare = Number(posted.lines[0].cogsAmount);
    expect(stockShare + cogsShare).toBe(100);
    const after = await summary(ctx);
    expect(Number(after.currentStock)).toBe(onHandBefore);
    expect(Number(after.stockValue)).toBeCloseTo(valueBefore + stockShare, 2);
    expect(Number(after.avgCost)).toBeCloseTo(Number(after.stockValue) / Number(after.currentStock), 3);

    // The voucher: Dr Stock In Hand + Dr Cost of Goods Sold / Cr Expenses Included In Valuation 100.
    const entries = await asSystem(() => prisma.glEntry.findMany({ where: { companyId: ctx.companyId, voucher: { sourceType: 'LANDED_COST', sourceId: draft.id } }, select: { accountId: true, debit: true, credit: true } }));
    const of = (id: string) => entries.filter((e) => e.accountId === id).reduce((a, e) => a + Number(e.debit) - Number(e.credit), 0);
    expect(of(code('stock_in_hand').id)).toBeCloseTo(stockShare, 2);
    expect(of(code('cost_of_goods_sold').id)).toBeCloseTo(cogsShare, 2);
    expect(of(accounts.find((a) => a.accountType === 'EXPENSES_INCLUDED_IN_VALUATION')!.id)).toBeCloseTo(-100, 2);
    // Stock In Hand still equals the stock value.
    expect(await stockInHand(ctx, code('stock_in_hand').id)).toBeCloseTo(Number(after.stockValue) - before, 2);

    // Posting again does nothing; a posted voucher can't change or go.
    expect(ok<Voucher>(await api.post(`/api/v1/landed-costs/${draft.id}/post`)).status).toBe('POSTED');
    expect((await api.delete(`/api/v1/landed-costs/${draft.id}`)).status).toBe(400);
    expect((await api.put(`/api/v1/landed-costs/${draft.id}`).send({ shopId: ctx.shopId, voucherDate: todayDateString(), receiptIds: [gr], charges: [{ description: 'X', amount: 1 }] })).status).toBe(400);

    // A charge can't go to a party's account; a receipt can't be listed twice or be another shop's.
    expect((await api.post('/api/v1/landed-costs').send({ shopId: ctx.shopId, voucherDate: todayDateString(), receiptIds: [gr], charges: [{ description: 'Duty', amount: 5, accountId: code('debtors').id }] })).status).toBe(400);
    expect((await api.post('/api/v1/landed-costs').send({ shopId: ctx.shopId, voucherDate: todayDateString(), receiptIds: [gr, gr], charges: [{ description: 'Duty', amount: 5 }] })).status).toBe(400);

    // Once everything is gone, landed cost on that receipt is refused (book it as an expense).
    await issue(ctx, Number((await summary(ctx)).currentStock));
    const late = ok<Voucher>(await api.post('/api/v1/landed-costs').send({ shopId: ctx.shopId, voucherDate: todayDateString(), receiptIds: [gr], charges: [{ description: 'Late freight', amount: 50 }] }));
    const refused = await api.post(`/api/v1/landed-costs/${late.id}/post`);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toMatch(/expense/);
    expect(ok<Voucher>(await api.get(`/api/v1/landed-costs/${late.id}`)).status).toBe('DRAFT');
    ok(await api.delete(`/api/v1/landed-costs/${late.id}`));
  });

  it('raises the FIFO layer cost of the receipt for a FIFO shop, and posts nothing to books that are not active', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { costingMethod: 'FIFO' } }));
    const gr = await receive(ctx, 10, 20);
    // Spread by quantity this time: all 10 still in stock, so all 50 to stock: +5 per unit on the receipt's layer.
    const draft = ok<Voucher>(await api.post('/api/v1/landed-costs').send({ shopId: ctx.shopId, voucherDate: todayDateString(), allocation: 'QUANTITY', receiptIds: [gr], charges: [{ description: 'Insurance', amount: 50 }] }));
    ok(await api.post(`/api/v1/landed-costs/${draft.id}/post`));
    const layer = await asSystem(() => prisma.costLayer.findFirstOrThrow({ where: { grId: gr, productId: ctx.productId } }));
    expect(Number(layer.unitCost)).toBeCloseTo(25, 4);
    expect(await asSystem(() => prisma.glVoucher.count({ where: { companyId: ctx.companyId, sourceType: 'LANDED_COST' } }))).toBe(0);
    const ledger = await asSystem(() => prisma.stockLedger.findFirstOrThrow({ where: { shopId: ctx.shopId, productId: ctx.productId, transactionType: 'LANDED_COST' } }));
    expect({ in: Number(ledger.inQty), out: Number(ledger.outQty), value: Number(ledger.value) }).toEqual({ in: 0, out: 0, value: 50 });
  });

  it("keeps each company's vouchers to itself, with forced row-level security", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const grA = await receive(a, 2, 10);
    const voucher = ok<Voucher>(await authed(app, a.token).post('/api/v1/landed-costs').send({ shopId: a.shopId, voucherDate: todayDateString(), receiptIds: [grA], charges: [{ description: 'Freight', amount: 10 }] }));
    const apiB = authed(app, b.token);
    expect((await apiB.get(`/api/v1/landed-costs/${voucher.id}`)).status).toBe(404);
    expect((await apiB.post('/api/v1/landed-costs').send({ shopId: b.shopId, voucherDate: todayDateString(), receiptIds: [grA], charges: [{ description: 'Freight', amount: 10 }] })).status).toBe(400);
    const rows = await prisma.$queryRaw<{ relname: string; protected: boolean }[]>`SELECT relname, (relrowsecurity AND relforcerowsecurity) AS protected FROM pg_class WHERE relname IN ('landed_cost_vouchers', 'landed_cost_receipts', 'landed_cost_charges', 'landed_cost_lines')`;
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.protected)).toBe(true);
  });
});
