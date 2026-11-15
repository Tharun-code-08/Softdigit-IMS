import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { LedgerHealthService } from '../src/modules/accounting/health/ledger-health.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Exchange rate revaluation (accounting roadmap slice 6.2): open foreign-currency invoices and bills restated at the
 * rate on a date, the unrealized gain or loss posted that day against the parties and reversed the next; one live
 * revaluation per date; cancelling cancels both vouchers out; a currency without a rate on the date is refused.
 */
describe('Exchange rate revaluation (e2e)', () => {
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
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('restates open USD invoices and bills, reverses the next day, and cancels cleanly', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const chart = ok<{ id: string; code: string }[]>(await api.get('/api/v1/accounting/accounts'));
    const bank = chart.find((a) => a.code === '1121')!;
    ok(await api.post('/api/v1/accounting/modes-of-payment').send({ name: 'NEFT', type: 'BANK', accountId: bank.id }));
    const customer = await asSystem(() => prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('EXP'), customerName: `Overseas Buyer ${uniqueCode('')}` } }));
    const supplier = await asSystem(() => prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('IMP'), supplierName: `Overseas Vendor ${uniqueCode('')}`, country: 'United States' } }));

    // 1,000 USD invoiced at 83 with 400 received at 83; a 500 USD bill at 83. Today's rate is 84.
    const invoice = ok<{ id: string; invoiceNumber: string }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: customer.id, invoiceDate: today, currency: 'USD', exchangeRate: 83, items: [{ description: 'Export consulting', quantity: 1, unitPrice: 1000, gstRate: 0 }] }),
    );
    ok(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 400, method: 'NEFT', exchangeRate: 83 }));
    const bill = ok<{ id: string; billNumber: string }>(
      await api.post('/api/v1/supplier-bills').send({ supplierId: supplier.id, shopId: ctx.shopId, billDate: today, currency: 'USD', exchangeRate: 83, supplierInvoiceNumber: uniqueCode('US'), items: [{ description: 'Software licence', accountId: accounts.office_rent, quantity: 1, unitCost: 500, gstRate: 0 }] }),
    );
    ok(await api.post('/api/v1/accounting/exchange-rates').send({ currency: 'USD', rateDate: today, rate: 84 }));

    // The preview: the invoice's 600 open is worth 50,400 against 49,800 carried (a gain of 600); the bill's 500 is
    // owed 42,000 against 41,500 (a loss of 500).
    type Line = { documentNumber: string; openAmount: string; carryingValue: string; revaluedValue: string; difference: string };
    type Preview = { date: string; lines: Line[]; totals: { gain: string; loss: string; net: string }; problems: string[]; existingId: string | null };
    const preview = ok<Preview>(await api.post('/api/v1/accounting/fx-revaluations/preview').send({ date: today }));
    const row = (n: string) => preview.lines.find((l) => l.documentNumber === n)!;
    expect([row(invoice.invoiceNumber).openAmount, row(invoice.invoiceNumber).carryingValue, row(invoice.invoiceNumber).revaluedValue, row(invoice.invoiceNumber).difference].map(Number)).toEqual([600, 49800, 50400, 600]);
    expect([row(bill.billNumber).openAmount, row(bill.billNumber).carryingValue, row(bill.billNumber).revaluedValue, row(bill.billNumber).difference].map(Number)).toEqual([500, 41500, 42000, 500]);
    expect([preview.totals.gain, preview.totals.loss, preview.totals.net].map(Number)).toEqual([600, 500, 100]);
    expect([preview.problems, preview.existingId]).toEqual([[], null]);

    // Posted today, reversed tomorrow.
    const posted = ok<{ id: string; status: string; voucherId: string; reversalVoucherId: string; lines: unknown[] }>(await api.post('/api/v1/accounting/fx-revaluations').send({ date: today, remarks: 'Month end' }));
    expect([posted.status, posted.lines.length, Boolean(posted.voucherId), Boolean(posted.reversalVoucherId)]).toEqual(['POSTED', 2, true, true]);
    const voucher = async (event: string) => {
      const v = await asSystem(() =>
        prisma.glVoucher.findFirstOrThrow({ where: { companyId: ctx.companyId, sourceType: 'FX_REVALUATION', sourceId: posted.id, sourceEvent: event }, include: { entries: { include: { account: { select: { templateKey: true } } } } } }),
      );
      return { date: v.postingDate.toISOString().slice(0, 10), lines: v.entries.map((e) => [e.account.templateKey, e.debit.toFixed(2), e.credit.toFixed(2)]).sort() };
    };
    expect(await voucher('POST')).toEqual({
      date: today,
      lines: [
        ['creditors', '0.00', '500.00'],
        ['debtors', '600.00', '0.00'],
        ['unrealized_exchange_gain_loss', '0.00', '100.00'],
      ],
    });
    // The ledger records a reversal as REVERSE:<the event it undoes>.
    expect(await voucher('REVERSE:POST')).toEqual({
      date: shift(today, 1),
      lines: [
        ['creditors', '500.00', '0.00'],
        ['debtors', '0.00', '600.00'],
        ['unrealized_exchange_gain_loss', '100.00', '0.00'],
      ],
    });
    const health = await app.get(LedgerHealthService).run(ctx.companyId, 'MANUAL');
    expect(health.checks.filter((c) => c.key === 'receivables_match' || c.key === 'payables_match').map((c) => c.ok)).toEqual([true, true]);

    // One live revaluation a date.
    const again = await api.post('/api/v1/accounting/fx-revaluations').send({ date: today });
    expect(again.status).toBe(409);
    expect(messageOf(again)).toMatch(/already revalued/);

    // Cancelled: both vouchers cancelled out, so the unrealized account is back to nothing; then it can be redone.
    const cancelled = ok<{ status: string }>(await api.post(`/api/v1/accounting/fx-revaluations/${posted.id}/cancel`).send({ reason: 'Wrong month-end rate' }));
    expect(cancelled.status).toBe('CANCELLED');
    expect((await voucher('CANCEL')).date).toBe(today);
    expect((await voucher('CANCEL_REVERSAL')).date).toBe(shift(today, 1));
    const [unrealized] = await asSystem(() =>
      prisma.$queryRaw<{ balance: string }[]>`SELECT coalesce(sum(e.debit) - sum(e.credit), 0)::text AS balance FROM gl_entries e JOIN gl_accounts a ON a.id = e.account_id WHERE e.company_id = ${ctx.companyId}::uuid AND a.template_key = 'unrealized_exchange_gain_loss'`,
    );
    expect(Number(unrealized.balance)).toBe(0);
    const redone = ok<{ status: string }>(await api.post('/api/v1/accounting/fx-revaluations').send({ date: today }));
    expect(redone.status).toBe('POSTED');
    const list = ok<{ status: string }[]>(await api.get('/api/v1/accounting/fx-revaluations'));
    expect(list.map((r) => r.status).sort()).toEqual(['CANCELLED', 'POSTED']);

    // A EUR invoice with no EUR rate on the date: the preview names it and posting is refused.
    ok(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: customer.id, invoiceDate: today, currency: 'EUR', exchangeRate: 90, items: [{ description: 'Export support', quantity: 1, unitPrice: 100, gstRate: 0 }] }));
    const withEur = ok<Preview>(await api.post('/api/v1/accounting/fx-revaluations/preview').send({ date: today }));
    expect(withEur.problems.join(' ')).toMatch(/no EUR exchange rate/);
    ok(await api.post(`/api/v1/accounting/fx-revaluations/${(list.find((r) => r.status === 'POSTED') as unknown as { id: string }).id}/cancel`).send({ reason: 'Redo with EUR' }));
    const refused = await api.post('/api/v1/accounting/fx-revaluations').send({ date: today });
    expect(refused.status).toBe(400);
    expect(messageOf(refused)).toMatch(/no EUR exchange rate/);
    // Not after today.
    const future = await api.post('/api/v1/accounting/fx-revaluations/preview').send({ date: shift(today, 1) });
    expect(future.status).toBe(400);
  });
});
