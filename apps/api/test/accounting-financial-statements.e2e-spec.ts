import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { GlBalancesService } from '../src/modules/accounting/reports/gl-balances.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Section = { rows: { code: string; name: string; amounts: string[] }[]; total: string[] };
type ProfitAndLoss = { columns: { from: string; to: string }[]; income: Section; expense: Section; netProfit: string[] };
type BalanceSheet = { columns: unknown[]; asset: Section; liability: Section; equity: Section; provisionalProfit: string[]; totalLiabilitiesAndEquity: string[]; difference: string[] };
type CashFlow = { sections: { key: string; total: string; lines: { label: string; amount: string }[] }[]; netChange: string; openingCash: string; closingCash: string; reconciles: boolean };
type TrialBalance = { rows: { code: string; closing: { debit: string; credit: string } }[]; totals: unknown; balanced: boolean };

/**
 * The cash flow lists the lines of a section in the order the chart's accounts were read, and that read has no ORDER BY, so the order can
 * change from one request to the next (on CI it did, between two reads of the same books). Compare the lines by label instead.
 */
const withLinesByLabel = <T extends { cf: CashFlow }>(read: T): T => ({
  ...read,
  cf: { ...read.cf, sections: read.cf.sections.map((s) => ({ ...s, lines: [...s.lines].sort((a, b) => a.label.localeCompare(b.label)) })) },
});

/**
 * Financial statements (accounting roadmap slice 2.7): after a purchase, a sale
 * and a receipt the Profit and Loss, Balance Sheet and Cash Flow agree with
 * each other and with the trial balance, per period too; balance snapshots
 * change nothing a report shows, and lines posted after a snapshot still count.
 */
describe('Financial statements (e2e)', () => {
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

  it('agree with each other and the trial balance, before and after balance snapshots', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);

    const supplier = await TenantContext.runWithSystemAccess(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: today,
        shopId: ctx.shopId,
        supplierName: supplier.supplierName,
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 30 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    ok(await api.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).send({ supplierId: ctx.supplierId, billDate: today }));
    const invoice = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 100, invoiceDate: today }));
    ok(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 40, method: 'CASH' }));

    const read = async () => ({
      pnl: ok<ProfitAndLoss>(await api.get('/api/v1/accounting/reports/profit-and-loss')),
      bs: ok<BalanceSheet>(await api.get('/api/v1/accounting/reports/balance-sheet')),
      cf: ok<CashFlow>(await api.get('/api/v1/accounting/reports/cash-flow')),
      tb: ok<TrialBalance>(await api.get('/api/v1/accounting/reports/trial-balance')),
    });
    const before = await read();
    const { pnl, bs, cf, tb } = before;

    // Profit and Loss: the sale is income; profit = income − expenses, and matches the trial balance.
    expect(pnl.income.rows.some((r) => r.name === 'Sales' && Number(r.amounts[0]) > 0)).toBe(true);
    expect(Number(pnl.netProfit[0])).toBeCloseTo(Number(pnl.income.total[0]) - Number(pnl.expense.total[0]), 2);
    const tbProfit = tb.rows
      .filter((r) => r.code.startsWith('4') || r.code.startsWith('5'))
      .reduce((s, r) => s + Number(r.closing.credit) - Number(r.closing.debit), 0);
    expect(Number(pnl.netProfit[0])).toBeCloseTo(tbProfit, 2);

    // Balance Sheet: balances, with the year's profit shown until it is closed into equity.
    expect(bs.difference).toEqual(['0.00']);
    expect(bs.provisionalProfit).toEqual(pnl.netProfit);
    expect(bs.asset.rows.find((r) => r.name === 'Stock In Hand')?.amounts).toEqual(['300.00']);
    expect(bs.liability.rows.find((r) => r.name === 'Creditors')?.amounts).toEqual(['300.00']);

    // Cash Flow: the 40 received in cash, explained by profit and working capital.
    expect(cf).toMatchObject({ openingCash: '0.00', closingCash: '40.00', netChange: '40.00', reconciles: true });
    expect(cf.sections.find((s) => s.key === 'operating')?.total).toBe('40.00');

    // Per month: one column per month of the fiscal year so far, adding up to the year.
    const monthly = ok<ProfitAndLoss>(await api.get('/api/v1/accounting/reports/profit-and-loss').query({ periodicity: 'MONTHLY' }));
    expect(monthly.columns[0].from).toBe(pnl.columns[0].from);
    expect(monthly.columns[monthly.columns.length - 1].to).toBe(today);
    expect(monthly.netProfit.reduce((s, v) => s + Number(v), 0)).toBeCloseTo(Number(pnl.netProfit[0]), 2);

    // One shop: every line here carries the shop, so it is the whole profit.
    const shopPnl = ok<ProfitAndLoss>(await api.get('/api/v1/accounting/reports/profit-and-loss').query({ shopId: ctx.shopId }));
    expect(shopPnl.netProfit).toEqual(pnl.netProfit);

    // Snapshots change nothing a report shows, and refreshing twice is harmless.
    const balances = app.get(GlBalancesService);
    const first = await TenantContext.runWithSystemAccess(() => balances.refresh(ctx.companyId));
    expect(first.rows).toBeGreaterThan(0);
    const again = await TenantContext.runWithSystemAccess(() => balances.refresh(ctx.companyId));
    expect(again).toEqual({ throughSeq: first.throughSeq, rows: 0 });
    const after = await read();
    expect(withLinesByLabel(after)).toEqual(withLinesByLabel(before));

    // A receipt after the snapshot still counts (it sits above the watermark).
    ok(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 10, method: 'CASH' }));
    const later = ok<CashFlow>(await api.get('/api/v1/accounting/reports/cash-flow'));
    expect(later).toMatchObject({ closingCash: '50.00', reconciles: true });
    const laterTb = ok<TrialBalance>(await api.get('/api/v1/accounting/reports/trial-balance'));
    expect(laterTb.balanced).toBe(true);

    // Too many columns is refused rather than run.
    const tooMany = await api.get('/api/v1/accounting/reports/balance-sheet').query({ from: '2020-01-01', to: today, periodicity: 'MONTHLY' });
    expect(tooMany.status).toBe(400);
  });
});
