import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { activateBooks, accountBalance } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type FiscalYear = { id: string; label: string; startDate: string; endDate: string; periods: { name: string; startDate: string; endDate: string }[] };
type CostCenter = { id: string; code: string; name: string; parentId: string | null; shopId: string | null };
type Budget = { id: string; status: string; total: string; accounts: { accountId: string; amount: string; monthly?: string[] }[] };

const day = (iso: string) => iso.slice(0, 10);

/**
 * Budgets (accounting roadmap slice 6.5): a cost center's budget for a fiscal year per expense account, spread over the
 * months, checked when journals and supplier bills post (stop refuses, warn posts with an X-Warnings header), while
 * what the system posts on its own is never refused but still counts; the variance report sets budget against actual.
 */
describe('Budgets (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');
  const warningsOf = (res: Response): string[] => (res.headers['x-warnings'] ? (JSON.parse(decodeURIComponent(String(res.headers['x-warnings']))) as string[]) : []);

  async function setUp() {
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const fy = ok<FiscalYear[]>(await api.get('/api/v1/accounting/fiscal-years')).find((f) => day(f.startDate) <= today && today <= day(f.endDate))!;
    const index = fy.periods.findIndex((p) => day(p.startDate) <= today && today <= day(p.endDate));
    const costCenters = ok<CostCenter[]>(await api.get('/api/v1/accounting/cost-centers'));
    const main = costCenters.find((c) => !c.parentId)!;
    const shopCenter = costCenters.find((c) => c.shopId === ctx.shopId)!;
    /** A journal of `amount` to an expense account for the shop, against Cash, submitted (posts: no approval threshold). */
    const journal = async (accountId: string, amount: number) => {
      const draft = ok<{ id: string }>(
        await api.post('/api/v1/accounting/journal-entries').send({ remarks: 'Budget test', lines: [{ accountId, debit: amount, shopId: ctx.shopId }, { accountId: accounts.cash, credit: amount }] }),
      );
      const res = await api.post(`/api/v1/accounting/journal-entries/${draft.id}/submit`).send({});
      return { id: draft.id, res };
    };
    return { ctx, api, today, accounts, fy, index, main, shopCenter, journal };
  }

  it('warns over the budget to the month end, stops over the year, lets the system post, and reports the variance', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, today, accounts, fy, index, main, shopCenter, journal } = await setUp();

    // The shop's rent: 12,000 for the year, evenly 1,000 a month; warned about the running monthly budget only.
    const toDate = 1000 * (index + 1);
    const rent = ok<Budget>(
      await api.post('/api/v1/accounting/budgets').send({
        fiscalYearId: fy.id,
        costCenterId: shopCenter.id,
        annualAction: 'IGNORE',
        monthlyAction: 'WARN',
        accounts: [{ accountId: accounts.office_rent, amount: 12000 }],
      }),
    );
    expect(rent.status).toBe('DRAFT');
    // The company's telephone (its top cost center covers the shop): 5,000 for the year, stopped there.
    const phone = ok<Budget>(
      await api.post('/api/v1/accounting/budgets').send({ fiscalYearId: fy.id, costCenterId: main.id, annualAction: 'STOP', monthlyAction: 'IGNORE', accounts: [{ accountId: accounts.telephone, amount: 5000 }] }),
    );

    // Drafts are checked against nothing.
    const early = await journal(accounts.telephone, 6000);
    expect(early.res.status).toBe(201);
    expect(warningsOf(early.res)).toEqual([]);

    ok(await api.post(`/api/v1/accounting/budgets/${rent.id}/activate`).send({}));
    ok(await api.post(`/api/v1/accounting/budgets/${phone.id}/activate`).send({}));

    // Rent over the budget to the end of this month: posted, with a warning.
    const overMonth = await journal(accounts.office_rent, toDate + 100);
    expect(overMonth.res.status).toBe(201);
    expect(unwrap<{ status: string }>(overMonth.res.body).status).toBe('POSTED');
    const [warning, ...others] = warningsOf(overMonth.res);
    expect(others).toEqual([]);
    expect(warning).toContain(`Over budget: 5202 Office Rent at ${shopCenter.name}: the budget to the end of ${fy.periods[index].name} is ${toDate.toFixed(2)}`);

    // Telephone is already at 6,000 of 5,000: any more is refused, and nothing posts.
    const before = await accountBalance(app, ctx.companyId, accounts.telephone);
    const stopped = await journal(accounts.telephone, 1);
    expect(stopped.res.status).toBe(409);
    expect(stopped.res.body.error.code).toBe('BUDGET_EXCEEDED');
    expect(messageOf(stopped.res)).toContain(`5204 Telephone and Internet at ${main.name}: the budget for ${fy.label} is 5000.00; this takes it to 6001.00, 1001.00 over`);
    expect(ok<{ status: string }>(await api.get(`/api/v1/accounting/journal-entries/${stopped.id}`)).status).toBe('DRAFT');
    expect(await accountBalance(app, ctx.companyId, accounts.telephone)).toBe(before);

    // Revised to 7,000: up to the budget posts, past it does not.
    ok(await api.patch(`/api/v1/accounting/budgets/${phone.id}`).send({ fiscalYearId: fy.id, costCenterId: main.id, annualAction: 'STOP', monthlyAction: 'IGNORE', accounts: [{ accountId: accounts.telephone, amount: 7000 }] }));
    expect((await journal(accounts.telephone, 1000)).res.status).toBe(201);
    expect((await journal(accounts.telephone, 1)).res.status).toBe(409);

    // A supplier bill is checked too: over the stop budget it is refused (and not saved); over a warn budget, saved with a warning.
    const invoiceNumber = uniqueCode('BG');
    const refusedBill = await api.post('/api/v1/supplier-bills').send({
      supplierId: ctx.supplierId,
      shopId: ctx.shopId,
      billDate: today,
      supplierInvoiceNumber: invoiceNumber,
      items: [{ description: 'Phone bill', accountId: accounts.telephone, quantity: 1, unitCost: 100, gstRate: 0 }],
    });
    expect(refusedBill.status).toBe(409);
    expect(refusedBill.body.error.code).toBe('BUDGET_EXCEEDED');
    const bills = ok<{ items?: { supplierInvoiceNumber: string | null }[] } | { supplierInvoiceNumber: string | null }[]>(await api.get('/api/v1/supplier-bills'));
    const billRows = Array.isArray(bills) ? bills : (bills.items ?? []);
    expect(billRows.some((b) => b.supplierInvoiceNumber === invoiceNumber)).toBe(false);
    const warnedBill = await api.post('/api/v1/supplier-bills').send({
      supplierId: ctx.supplierId,
      shopId: ctx.shopId,
      billDate: today,
      supplierInvoiceNumber: uniqueCode('BG'),
      items: [{ description: 'Rent', accountId: accounts.office_rent, quantity: 1, unitCost: 200, gstRate: 0 }],
    });
    expect(warnedBill.status).toBe(201);
    expect(warningsOf(warnedBill).join(' ')).toContain('5202 Office Rent');

    // What the system posts on its own is never refused: a day's deferred telephone expense is recognized anyway.
    ok(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: ctx.supplierId,
        shopId: ctx.shopId,
        billDate: today,
        supplierInvoiceNumber: uniqueCode('BG'),
        items: [{ description: 'Phone, today', accountId: accounts.telephone, quantity: 1, unitCost: 500, gstRate: 0, serviceStartDate: today, serviceEndDate: today }],
      }),
    );
    const run = ok<{ posted: number; amount: string; failed: unknown[] }>(await api.post('/api/v1/accounting/deferred/process').send({}));
    expect([run.posted, run.amount, run.failed]).toEqual([1, '500.00', []]);
    expect(await accountBalance(app, ctx.companyId, accounts.telephone)).toBe('7500.00');

    // Cancelled, the telephone budget stops nothing.
    ok(await api.post(`/api/v1/accounting/budgets/${phone.id}/cancel`).send({ reason: 'Plan changed' }));
    expect((await journal(accounts.telephone, 1)).res.status).toBe(201);

    // The variance report: the active rent budget against what was posted to the shop's rent.
    const report = ok<{
      through: { label: string };
      budgets: { id: string; lines: { account: { code: string }; annual: string; budgetToDate: string; actualToDate: string; variance: string; actualYear: string; monthly: { budget: string; actual: string }[] }[] }[];
    }>(await api.get('/api/v1/accounting/budgets/variance').query({ fiscalYearId: fy.id }));
    expect(report.through.label).toBe(fy.periods[index].name);
    expect(report.budgets.map((b) => b.id)).toEqual([rent.id]);
    const [line] = report.budgets[0].lines;
    const spent = toDate + 100 + 200;
    expect([line.account.code, line.annual, line.budgetToDate, line.actualToDate, line.variance, line.actualYear]).toEqual([
      '5202',
      '12000.00',
      toDate.toFixed(2),
      spent.toFixed(2),
      (toDate - spent).toFixed(2),
      spent.toFixed(2),
    ]);
    expect(line.monthly[index]).toEqual({ budget: '1000.00', actual: spent.toFixed(2) });
    const csv = await api.get('/api/v1/accounting/budgets/variance/csv').query({ fiscalYearId: fy.id });
    expect(csv.status).toBe(200);
    expect(csv.text.split('\n')[0]).toContain('"Cost center","Account code","Account","Budget for the year"');
    // Amounts go out as numbers, so a negative variance stays a number in a spreadsheet.
    expect(csv.text).toContain(`"5202","Office Rent","12000","${toDate}","${spent}","${toDate - spent}"`);
  });

  it('checks what a budget and a distribution may hold', async () => {
    if (!E2E_DB_ENABLED) return;
    const { api, accounts, fy, main, shopCenter } = await setUp();

    const even = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, percent: i === 11 ? 8.3337 : 8.3333 }));
    const short = await api.post('/api/v1/accounting/monthly-distributions').send({ name: 'Short', months: even.map((m) => ({ ...m, percent: 8 })) });
    expect(short.status).toBe(400);
    expect(messageOf(short)).toMatch(/add up to 96%/);
    const festive = ok<{ id: string; months: { month: number; percent: string }[] }>(
      await api.post('/api/v1/accounting/monthly-distributions').send({ name: 'Festive', months: even.map((m) => (m.month === 10 ? { month: 10, percent: 8.3337 } : m.month === 12 ? { month: 12, percent: 8.3333 } : m)) }),
    );
    expect(festive.months).toHaveLength(12);

    const notExpense = await api.post('/api/v1/accounting/budgets').send({ fiscalYearId: fy.id, costCenterId: shopCenter.id, accounts: [{ accountId: accounts.cash, amount: 100 }] });
    expect(notExpense.status).toBe(400);
    expect(messageOf(notExpense)).toMatch(/not an expense account/);
    const twice = await api.post('/api/v1/accounting/budgets').send({
      fiscalYearId: fy.id,
      costCenterId: shopCenter.id,
      accounts: [
        { accountId: accounts.travel, amount: 100 },
        { accountId: accounts.travel, amount: 200 },
      ],
    });
    expect(twice.status).toBe(400);

    const budget = ok<Budget>(
      await api.post('/api/v1/accounting/budgets').send({ fiscalYearId: fy.id, costCenterId: shopCenter.id, monthlyDistributionId: festive.id, accounts: [{ accountId: accounts.travel, amount: 1200 }] }),
    );
    const detail = ok<Budget & { months: { label: string }[] }>(await api.get(`/api/v1/accounting/budgets/${budget.id}`));
    expect(detail.months).toHaveLength(12);
    expect(detail.accounts[0].monthly!.reduce((s, m) => s + Number(m), 0).toFixed(2)).toBe('1200.00');

    // One live budget per cost center and year; the distribution in use cannot go.
    const again = await api.post('/api/v1/accounting/budgets').send({ fiscalYearId: fy.id, costCenterId: shopCenter.id, accounts: [{ accountId: accounts.travel, amount: 1 }] });
    expect(again.status).toBe(409);
    expect((await api.delete(`/api/v1/accounting/monthly-distributions/${festive.id}`)).status).toBe(409);

    // A draft can be deleted; an active budget is cancelled instead, which frees its cost center and year.
    ok(await api.post(`/api/v1/accounting/budgets/${budget.id}/activate`).send({}));
    expect((await api.delete(`/api/v1/accounting/budgets/${budget.id}`)).status).toBe(409);
    // An active budget is revised in place (amounts, spread), but keeps its cost center and year.
    const revised = ok<Budget>(
      await api.patch(`/api/v1/accounting/budgets/${budget.id}`).send({ fiscalYearId: fy.id, costCenterId: shopCenter.id, monthlyDistributionId: festive.id, accounts: [{ accountId: accounts.travel, amount: 1500 }] }),
    );
    expect([revised.status, revised.total]).toEqual(['ACTIVE', '1500.00']);
    const elsewhere = await api.patch(`/api/v1/accounting/budgets/${budget.id}`).send({ fiscalYearId: fy.id, costCenterId: main.id, accounts: [{ accountId: accounts.travel, amount: 1500 }] });
    expect(elsewhere.status).toBe(400);
    ok(await api.post(`/api/v1/accounting/budgets/${budget.id}/cancel`).send({ reason: 'Redo' }));
    const fresh = ok<Budget>(await api.post('/api/v1/accounting/budgets').send({ fiscalYearId: fy.id, costCenterId: shopCenter.id, accounts: [{ accountId: accounts.travel, amount: 1 }] }));
    ok(await api.delete(`/api/v1/accounting/budgets/${fresh.id}`));
    // Only a cancelled budget used it now: the distribution can go.
    ok(await api.delete(`/api/v1/accounting/monthly-distributions/${festive.id}`));
  });
});
