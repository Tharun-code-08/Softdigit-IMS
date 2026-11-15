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
 * Foreign-currency sales (accounting roadmap slice 6.1b): a USD invoice at the company's rate posted to the books in
 * rupees; receipts at their own rates taking Debtors off at the invoice's, the difference a realized exchange gain or
 * loss; an invoice paid in odd parts settling to the paisa; the stale-rate guard; credit notes and payment entries
 * kept off foreign-currency invoices; the ledger health check and the GST register in rupees.
 */
describe('Foreign-currency sales (e2e)', () => {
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
  /** A document's posted voucher as [account key or code, debit, credit] rows, sorted. */
  const voucherLines = async (companyId: string, sourceType: string, sourceId: string) => {
    const voucher = await TenantContext.runWithSystemAccess(() =>
      prisma.glVoucher.findFirstOrThrow({ where: { companyId, sourceType, sourceId, sourceEvent: 'POST' }, include: { entries: { include: { account: { select: { templateKey: true, code: true } } } } } }),
    );
    return voucher.entries.map((e) => [e.account.templateKey ?? e.account.code, e.debit.toFixed(2), e.credit.toFixed(2)]).sort();
  };
  const outstandingIds = async (api: ReturnType<typeof authed>, partyId: string) => {
    const offered = ok<{ documents: { documentId: string }[] } | { documentId: string }[]>(await api.get(`/api/v1/accounting/payment-entries/outstanding?paymentType=RECEIVE&partyId=${partyId}`));
    return (Array.isArray(offered) ? offered : offered.documents).map((d) => d.documentId);
  };

  it('posts USD invoices and receipts in rupees with realized exchange gains and losses', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);
    const chart = ok<{ id: string; code: string }[]>(await api.get('/api/v1/accounting/accounts'));
    const bank = chart.find((a) => a.code === '1121')!;
    ok(await api.post('/api/v1/accounting/modes-of-payment').send({ name: 'NEFT', type: 'BANK', accountId: bank.id }));
    ok(await api.post('/api/v1/accounting/exchange-rates').send({ currency: 'USD', rateDate: today, rate: 83 }));
    const customer = await TenantContext.runWithSystemAccess(() =>
      prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('EXP'), customerName: `Overseas Buyer ${uniqueCode('')}` } }),
    );
    const lines = (sourceType: string, sourceId: string) => voucherLines(ctx.companyId, sourceType, sourceId);
    const debtorsOf = async () => {
      const [row] = await TenantContext.runWithSystemAccess(() =>
        prisma.$queryRaw<{ balance: string }[]>`SELECT coalesce(sum(e.debit) - sum(e.credit), 0)::text AS balance FROM gl_entries e JOIN gl_accounts a ON a.id = e.account_id WHERE e.company_id = ${ctx.companyId}::uuid AND a.template_key = 'debtors' AND e.party_id = ${customer.id}::uuid`,
      );
      return Number(row.balance).toFixed(2);
    };
    const invoice = (body: Record<string, unknown>) =>
      api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: customer.id, invoiceDate: today, items: [{ description: 'Export consulting', quantity: 1, unitPrice: 1000, gstRate: 0 }], ...body });

    // A USD invoice at the company's rate (83): Debtors and Sales in rupees.
    const first = ok<{ id: string; currency: string; fxRateUsed: string; totalValue: string }>(await invoice({ currency: 'usd' }));
    expect([first.currency, Number(first.fxRateUsed), Number(first.totalValue)]).toEqual(['USD', 83, 1000]);
    expect(await lines('INVOICE', first.id)).toEqual([
      ['debtors', '83000.00', '0.00'],
      ['sales', '0.00', '83000.00'],
    ]);

    // Received in part at 83.50: the bank takes 50,100, Debtors comes off at 83 (49,800), a gain of 300.
    const gain = ok<{ id: string; fxRateUsed: string }>(await api.post('/api/v1/payments').send({ invoiceId: first.id, amount: 600, method: 'NEFT', exchangeRate: 83.5 }));
    expect(Number(gain.fxRateUsed)).toBe(83.5);
    expect(await lines('PAYMENT_RECEIPT', gain.id)).toEqual([
      ['1121', '50100.00', '0.00'],
      ['debtors', '0.00', '49800.00'],
      ['exchange_gain_loss', '0.00', '300.00'],
    ]);

    // Guards while it is still open: no credit note, no payment entry, not offered for allocation.
    const credit = await api.post('/api/v1/credit-notes').send({ customerId: customer.id, shopId: ctx.shopId, invoiceId: first.id, reason: 'Short shipment', items: [{ description: 'Short shipment', quantity: 1, unitPrice: 10, gstRate: 0 }] });
    expect(credit.status).toBe(400);
    expect(messageOf(credit)).toMatch(/is in USD/);
    const entry = await api.post('/api/v1/accounting/payment-entries').send({ paymentType: 'RECEIVE', partyId: customer.id, shopId: ctx.shopId, method: 'NEFT', amount: 10, postingDate: today, allocations: [{ documentType: 'INVOICE', documentId: first.id, amount: 10 }] });
    expect(entry.status).toBe(400);
    expect(messageOf(entry)).toMatch(/A payment entry cannot be applied/);
    expect(await outstandingIds(api, customer.id)).not.toContain(first.id);

    // The rest at the company's rate: no gain or loss, and the invoice's Debtors is nothing.
    const rest = ok<{ id: string }>(await api.post('/api/v1/payments').send({ invoiceId: first.id, amount: 400, method: 'NEFT' }));
    expect(await lines('PAYMENT_RECEIPT', rest.id)).toEqual([
      ['1121', '33200.00', '0.00'],
      ['debtors', '0.00', '33200.00'],
    ]);
    expect(await debtorsOf()).toBe('0.00');

    // An invoice at a rate given, paid in odd parts at a lower rate: losses, and Debtors settles to the paisa.
    const odd = ok<{ id: string }>(await invoice({ currency: 'USD', exchangeRate: 83.3333, items: [{ description: 'Export support', quantity: 1, unitPrice: 100.01, gstRate: 0 }] }));
    expect(await lines('INVOICE', odd.id)).toEqual([
      ['debtors', '8334.16', '0.00'],
      ['sales', '0.00', '8334.16'],
    ]);
    for (const amount of [33.33, 33.33, 33.35]) ok(await api.post('/api/v1/payments').send({ invoiceId: odd.id, amount, method: 'NEFT', exchangeRate: 82 }));
    expect(await debtorsOf()).toBe('0.00');

    // The stale-rate guard: a EUR rate five days old is refused; a rate given is used as it is.
    ok(await api.post('/api/v1/accounting/exchange-rates').send({ currency: 'EUR', rateDate: shift(today, -5), rate: 90 }));
    const stale = await invoice({ currency: 'EUR' });
    expect(stale.status).toBe(400);
    expect(messageOf(stale)).toMatch(/latest EUR rate is from/);
    const noRate = await invoice({ currency: 'GBP' });
    expect(noRate.status).toBe(400);
    expect(messageOf(noRate)).toMatch(/no GBP exchange rate/);
    const eur = ok<{ id: string; fxRateUsed: string }>(await invoice({ currency: 'EUR', exchangeRate: 90.25 }));
    expect(Number(eur.fxRateUsed)).toBe(90.25);
    expect(await lines('INVOICE', eur.id)).toContainEqual(['debtors', '90250.00', '0.00']);

    // A rupee invoice is unchanged.
    const inr = ok<{ id: string; currency: string; fxRateUsed: string | null }>(await invoice({}));
    expect([inr.currency, inr.fxRateUsed]).toEqual(['INR', null]);
    expect(await lines('INVOICE', inr.id)).toEqual([
      ['debtors', '1000.00', '0.00'],
      ['sales', '0.00', '1000.00'],
    ]);

    // The ledger health check agrees, open foreign balances counted in rupees; the GST register is in rupees.
    const health = await app.get(LedgerHealthService).run(ctx.companyId, 'MANUAL');
    expect(health.checks.find((c) => c.key === 'receivables_match')).toMatchObject({ ok: true });
    const register = ok<{ rows: { number: string; taxable: string }[] }>(await api.get(`/api/v1/accounting/gst-reports/sales-register?from=${today}&to=${today}`));
    const eurRow = register.rows.find((r) => r.number && r.taxable === '90250.00');
    expect(eurRow).toBeTruthy();
  });

  it('keeps documents that say USD without a rate in rupees, as they were always posted', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);
    const chart = ok<{ id: string; code: string }[]>(await api.get('/api/v1/accounting/accounts'));
    const bank = chart.find((a) => a.code === '1121')!;
    ok(await api.post('/api/v1/accounting/modes-of-payment').send({ name: 'NEFT', type: 'BANK', accountId: bank.id }));
    ok(await api.post('/api/v1/accounting/exchange-rates').send({ currency: 'USD', rateDate: today, rate: 83 }));
    const lines = (sourceType: string, sourceId: string) => voucherLines(ctx.companyId, sourceType, sourceId);
    const order = async () => {
      const so = ok<{ id: string; currency: string; fxRateUsed: string | null }>(
        await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: today, customerId: ctx.customerId, currency: 'USD', items: [{ productId: ctx.productId, quantity: 1, uom: 'PCS', unitPrice: 500, taxRate: 0 }] }),
      );
      expect([so.currency, so.fxRateUsed]).toEqual(['USD', null]);
      ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`));
      return so;
    };
    const invoiceOf = (so: { id: string }) => api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, salesOrderId: so.id, invoiceDate: today });

    // A USD order without a rate from before the books were activated: until slice 0.4 every order said USD by the
    // column default, whatever its amounts were in. Its invoice keeps no rate and posts as it stands.
    const older = await order();
    const { activatedAt } = await TenantContext.runWithSystemAccess(() => prisma.accountingSettings.findUniqueOrThrow({ where: { companyId: ctx.companyId }, select: { activatedAt: true } }));
    await TenantContext.runWithSystemAccess(() => prisma.salesOrderHeader.update({ where: { id: older.id }, data: { createdAt: new Date(activatedAt!.getTime() - 86_400_000) } }));
    const legacy = ok<{ id: string; currency: string; fxRateUsed: string | null }>(await invoiceOf(older));
    expect([legacy.currency, legacy.fxRateUsed]).toEqual(['USD', null]);
    expect(await lines('INVOICE', legacy.id)).toContainEqual(['debtors', '500.00', '0.00']);

    // Receipts, credit notes and payment entries treat it as the rupee invoice it is: no rate, no exchange difference.
    const receipt = ok<{ id: string; fxRateUsed: string | null }>(await api.post('/api/v1/payments').send({ invoiceId: legacy.id, amount: 200, method: 'NEFT' }));
    expect(receipt.fxRateUsed).toBeNull();
    expect(await lines('PAYMENT_RECEIPT', receipt.id)).toEqual([
      ['1121', '200.00', '0.00'],
      ['debtors', '0.00', '200.00'],
    ]);
    ok(await api.post('/api/v1/credit-notes').send({ customerId: ctx.customerId, shopId: ctx.shopId, invoiceId: legacy.id, reason: 'Short shipment', items: [{ description: 'Short shipment', quantity: 1, unitPrice: 10, gstRate: 0 }] }));
    expect(await outstandingIds(api, ctx.customerId)).toContain(legacy.id);

    // An order since the books were activated is in the currency it says (Shopify and WooCommerce imports give theirs
    // without a rate): its invoice takes the company's rate.
    const recent = await order();
    const converted = ok<{ id: string; fxRateUsed: string }>(await invoiceOf(recent));
    expect(Number(converted.fxRateUsed)).toBe(83);
    expect(await lines('INVOICE', converted.id)).toContainEqual(['debtors', '41500.00', '0.00']);

    // The ledger health check agrees with both.
    const health = await app.get(LedgerHealthService).run(ctx.companyId, 'MANUAL');
    expect(health.checks.find((c) => c.key === 'receivables_match')).toMatchObject({ ok: true });
  });
});
