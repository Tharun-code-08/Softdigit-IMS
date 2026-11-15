import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { FiscalYearService } from '../src/modules/accounting/periods/fiscal-year.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Period = { id: string; name: string; status: string };
type Year = { id: string; label: string; isClosed: boolean; periods: Period[]; closings: { sequence: number; status: string; netProfit: string }[] };
type Closing = {
  fiscalYear: { id: string; isClosed: boolean };
  ended: boolean;
  blockers: string[];
  closingAccount: { code: string } | null;
  income: string;
  expense: string;
  netProfit: string;
  accounts: { code: string; amount: string }[];
  history: { sequence: number; status: string; netProfit: string; reopenReason: string | null }[];
};

/**
 * Year-end closing (accounting roadmap slice 6.3), on books moved back to start in fiscal year 2025-26 so a year that
 * has ended can be closed: what stops a closing (not ended, an earlier year open, a journal awaiting approval, a
 * non-equity account); the closing voucher moving income and expense by shop to Retained Earnings on 31 March; the
 * year's periods closed to postings; the profit and loss and cash flow still showing the year's profit and the balance
 * sheet holding it in Retained Earnings; reopening, a late adjustment, closing again; locking periods through a month;
 * the next fiscal year created ahead of time.
 */
describe('Year-end closing (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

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
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');

  it('closes a fiscal year into Retained Earnings, reopens it for an adjustment, and closes it again', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const { accounts } = await activateBooks(app, ctx);
    const chart = ok<{ id: string; code: string; templateKey: string | null }[]>(await api.get('/api/v1/accounting/accounts'));
    const bank = chart.find((a) => a.code === '1121')!;
    const retained = chart.find((a) => a.templateKey === 'retained_earnings')!;

    // Books that began in fiscal year 2025-26 (which has ended), with its periods.
    ok(await api.post('/api/v1/accounting/fiscal-years').send({ startYear: 2025 }));
    await TenantContext.runWithSystemAccess(() => prisma.accountingSettings.update({ where: { companyId: ctx.companyId }, data: { booksStartDate: new Date('2025-04-01T00:00:00.000Z') } }));
    const years = async () => ok<Year[]>(await api.get('/api/v1/accounting/fiscal-years'));
    const fy2025 = (await years()).find((y) => y.label === '2025-26')!;
    const fy2026 = (await years()).find((y) => y.label === '2026-27')!;

    const journal = async (postingDate: string, lines: Record<string, unknown>[], submit = true) => {
      const entry = ok<{ id: string }>(await api.post('/api/v1/accounting/journal-entries').send({ entryType: 'BANK', postingDate, remarks: 'Year-end test', lines }));
      if (submit) ok(await api.post(`/api/v1/accounting/journal-entries/${entry.id}/submit`).send({}));
      return entry.id;
    };
    const shop = ctx.shopId;
    // 2025-26: service income 10,000 and sales 2,500 in; rent 4,000 out. Profit 8,500.
    await journal('2025-06-15', [{ accountId: bank.id, debit: 10000 }, { accountId: accounts.service_income, credit: 10000, shopId: shop }]);
    await journal('2025-09-10', [{ accountId: accounts.office_rent, debit: 4000, shopId: shop }, { accountId: bank.id, credit: 4000 }]);
    await journal('2026-01-20', [{ accountId: bank.id, debit: 2500 }, { accountId: accounts.sales, credit: 2500, shopId: shop }]);
    // 2026-27 (this year): rent 1,000.
    await journal('2026-05-05', [{ accountId: accounts.office_rent, debit: 1000, shopId: shop }, { accountId: bank.id, credit: 1000 }]);

    const preview = async (id: string) => ok<Closing>(await api.get(`/api/v1/accounting/fiscal-years/${id}/closing`));
    expect(await preview(fy2025.id)).toMatchObject({
      ended: true,
      blockers: [],
      closingAccount: { code: '3004' },
      income: '12500.00',
      expense: '4000.00',
      netProfit: '8500.00',
      accounts: [
        { code: '4101', amount: '2500.00' },
        { code: '4102', amount: '10000.00' },
        { code: '5202', amount: '4000.00' },
      ],
      history: [],
    });
    const current = await preview(fy2026.id);
    expect(current.blockers).toEqual([`Fiscal year 2026-27 runs until 2027-03-31; close it after it ends.`, 'Close fiscal year 2025-26 first.']);
    const early = await api.post(`/api/v1/accounting/fiscal-years/${fy2026.id}/close`).send({});
    expect(early.status).toBe(400);
    expect(messageOf(early)).toMatch(/runs until 2027-03-31/);

    // A journal dated in the year awaiting approval stops the closing until it is dealt with.
    const pendingId = await journal('2025-12-01', [{ accountId: accounts.office_rent, debit: 300, shopId: shop }, { accountId: bank.id, credit: 300 }], false);
    await TenantContext.runWithSystemAccess(() => prisma.journalEntry.update({ where: { id: pendingId }, data: { status: 'PENDING_APPROVAL' } }));
    const pending = await api.post(`/api/v1/accounting/fiscal-years/${fy2025.id}/close`).send({});
    expect(pending.status).toBe(400);
    expect(messageOf(pending)).toMatch(/1 journal entry dated in the year waits for approval/);
    await TenantContext.runWithSystemAccess(() => prisma.journalEntry.update({ where: { id: pendingId }, data: { status: 'DRAFT' } }));
    ok(await api.delete(`/api/v1/accounting/journal-entries/${pendingId}`));
    const notEquity = await api.post(`/api/v1/accounting/fiscal-years/${fy2025.id}/close`).send({ closingAccountId: bank.id });
    expect(notEquity.status).toBe(400);
    expect(messageOf(notEquity)).toMatch(/not an equity account/);

    // Closed: income and expense by shop to Retained Earnings on 31 March, the periods closed.
    const closed = ok<Closing>(await api.post(`/api/v1/accounting/fiscal-years/${fy2025.id}/close`).send({ remarks: 'Audited' }));
    expect(closed).toMatchObject({ fiscalYear: { isClosed: true }, netProfit: '8500.00', history: [{ sequence: 1, status: 'POSTED', netProfit: '8500.00' }] });
    const voucherLines = async (sourceEvent: string) => {
      const voucher = await TenantContext.runWithSystemAccess(() =>
        prisma.glVoucher.findFirstOrThrow({ where: { companyId: ctx.companyId, sourceType: 'PERIOD_CLOSING', sourceId: fy2025.id, sourceEvent }, include: { entries: { include: { account: { select: { code: true } } } } } }),
      );
      expect(voucher).toMatchObject({ voucherType: 'PERIOD_CLOSING' });
      expect(voucher.postingDate.toISOString().slice(0, 10)).toBe('2026-03-31');
      return voucher.entries.map((e) => [e.account.code, e.shopId === shop ? 'shop' : null, e.debit.toFixed(2), e.credit.toFixed(2)]).sort();
    };
    expect(await voucherLines('CLOSE:1')).toEqual([
      ['3004', null, '0.00', '8500.00'],
      ['4101', 'shop', '2500.00', '0.00'],
      ['4102', 'shop', '10000.00', '0.00'],
      ['5202', 'shop', '0.00', '4000.00'],
    ]);
    let fy = (await years()).find((y) => y.id === fy2025.id)!;
    expect(fy.isClosed).toBe(true);
    expect(new Set(fy.periods.map((p) => p.status))).toEqual(new Set(['CLOSED']));
    expect(fy.closings).toMatchObject([{ sequence: 1, status: 'POSTED', netProfit: '8500' }]);
    const again = await api.post(`/api/v1/accounting/fiscal-years/${fy2025.id}/close`).send({});
    expect(again.status).toBe(409);
    const late = ok<{ id: string }>(
      await api.post('/api/v1/accounting/journal-entries').send({ entryType: 'BANK', postingDate: '2026-02-10', remarks: 'Too late', lines: [{ accountId: accounts.office_rent, debit: 50, shopId: shop }, { accountId: bank.id, credit: 50 }] }),
    );
    const refused = await api.post(`/api/v1/accounting/journal-entries/${late.id}/submit`).send({});
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(messageOf(refused)).toMatch(/closed/);
    ok(await api.delete(`/api/v1/accounting/journal-entries/${late.id}`));

    // The statements: the year still shows its profit; the balance sheet holds it in Retained Earnings.
    const report = (name: string, query: string) => api.get(`/api/v1/accounting/reports/${name}?${query}`);
    const pnl = async () => ok<{ netProfit: string[] }>(await report('profit-and-loss', 'from=2025-04-01&to=2026-03-31')).netProfit[0];
    const sheet = async () => {
      const bs = ok<{ equity: { rows: { code: string; amounts: string[] }[] }; provisionalProfit: string[]; difference: string[] }>(await report('balance-sheet', 'from=2025-04-01&to=2026-03-31'));
      // An account with nothing in it has no row.
      return { retained: bs.equity.rows.find((r) => r.code === '3004')?.amounts[0] ?? '0.00', provisional: bs.provisionalProfit[0], difference: bs.difference[0] };
    };
    expect(await pnl()).toBe('8500.00');
    expect(await sheet()).toEqual({ retained: '8500.00', provisional: '0.00', difference: '0.00' });
    const flow = ok<{ sections: { key: string; lines: { label: string; amount: string }[] }[]; reconciles: boolean }>(await report('cash-flow', 'from=2025-04-01&to=2026-03-31'));
    expect(flow.reconciles).toBe(true);
    expect(flow.sections.find((s) => s.key === 'operating')!.lines[0]).toEqual({ label: 'Net profit', amount: '8500.00' });
    // This year's profit and loss is untouched by last year's closing.
    expect(ok<{ netProfit: string[] }>(await report('profit-and-loss', 'from=2026-04-01&to=2027-03-31')).netProfit[0]).toBe('-1000.00');

    // Reopened (the later year first, if it were closed): the closing reversed, the periods locked.
    expect((await api.post(`/api/v1/accounting/fiscal-years/${fy2026.id}/reopen`).send({ reason: 'x' })).status).toBe(400);
    const reopened = ok<Closing>(await api.post(`/api/v1/accounting/fiscal-years/${fy2025.id}/reopen`).send({ reason: "Auditor's rent accrual" }));
    expect(reopened).toMatchObject({ fiscalYear: { isClosed: false }, history: [{ sequence: 1, status: 'REVERSED', reopenReason: "Auditor's rent accrual" }] });
    fy = (await years()).find((y) => y.id === fy2025.id)!;
    expect(new Set(fy.periods.map((p) => p.status))).toEqual(new Set(['LOCKED']));
    expect(await pnl()).toBe('8500.00');
    expect(await sheet()).toEqual({ retained: '0.00', provisional: '8500.00', difference: '0.00' });

    // A late adjustment in March, then closed again: a second closing with the new profit.
    const march = fy.periods.find((p) => p.name === 'Mar 2026')!;
    ok(await api.patch(`/api/v1/accounting/periods/${march.id}`).send({ status: 'OPEN' }));
    await journal('2026-03-31', [{ accountId: accounts.office_rent, debit: 500, shopId: shop }, { accountId: bank.id, credit: 500 }]);
    const reclosed = ok<Closing>(await api.post(`/api/v1/accounting/fiscal-years/${fy2025.id}/close`).send({ closingAccountId: retained.id }));
    expect(reclosed.history.map((h) => [h.sequence, h.status, h.netProfit])).toEqual([
      [1, 'REVERSED', '8500.00'],
      [2, 'POSTED', '8000.00'],
    ]);
    expect(await voucherLines('CLOSE:2')).toContainEqual(['3004', null, '0.00', '8000.00']);
    expect(await pnl()).toBe('8000.00');
    expect(await sheet()).toEqual({ retained: '8000.00', provisional: '0.00', difference: '0.00' });

    // Locking through a month locks every open period up to it.
    const june = (await years()).find((y) => y.id === fy2026.id)!.periods.find((p) => p.name === 'Jun 2026')!;
    expect(ok(await api.post('/api/v1/accounting/periods/lock-through').send({ periodId: june.id }))).toEqual({ locked: 3, through: 'Jun 2026' });
    expect((await years()).find((y) => y.id === fy2026.id)!.periods.slice(0, 4).map((p) => p.status)).toEqual(['LOCKED', 'LOCKED', 'LOCKED', 'OPEN']);

    // The next fiscal year is created within 60 days of the current one ending, once.
    const fiscalYears = app.get(FiscalYearService);
    expect(await fiscalYears.ensureNext(ctx.companyId, new Date('2027-01-15T00:00:00.000Z'))).toEqual({ created: [] });
    expect(await fiscalYears.ensureNext(ctx.companyId, new Date('2027-02-15T00:00:00.000Z'))).toEqual({ created: ['2027-28'] });
    expect(await fiscalYears.ensureNext(ctx.companyId, new Date('2027-02-15T00:00:00.000Z'))).toEqual({ created: [] });
    expect((await years()).map((y) => y.label)).toEqual(['2025-26', '2026-27', '2027-28']);
  });
});
