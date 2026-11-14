import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Invoice = { id: string; invoiceNumber: string; kind: string; totalValue: string; status: string; creditedValue: string };
type CreditNote = { id: string; creditNumber: string; amount: string; appliedAmt: string; status: string; items: { description: string; lineValue: string }[] };
type HealthRun = { checks: { key: string; ok: boolean }[] };

/**
 * Debit notes and credit notes with lines (accounting roadmap slice 3.3b): a
 * debit note charges more on an earlier invoice and posts like one; a credit
 * note without a return credits lines with their GST, settles the invoice it
 * names, and (unapplied) can be voided; both print.
 */
describe('Debit notes and credit notes with lines (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(240_000);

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

  it('charges more with debit notes, credits lines with credit notes, and keeps the books in step', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const balance = (key: string) => accountBalance(app, ctx.companyId, accounts[key]);
    const line = (description: string, unitPrice: number) => ({ description, quantity: 1, unitPrice, gstRate: 18 });

    const invoice = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [line('Consulting', 1000)] }));
    expect(invoice.totalValue).toBe('1180');

    // A debit note for freight on that invoice: its own number series, posted like an invoice.
    const debit = ok<Invoice>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, kind: 'DEBIT_NOTE', againstInvoiceId: invoice.id, items: [line('Freight', 200)] }),
    );
    expect(debit).toMatchObject({ kind: 'DEBIT_NOTE', totalValue: '236', status: 'ISSUED' });
    expect(debit.invoiceNumber).toMatch(/^DN/);
    expect(await balance('debtors')).toBe('1416.00');
    expect(await balance('sales')).toBe('-1200.00');
    // A debit note needs its invoice, and charges on an invoice, not on another debit note.
    expect((await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, kind: 'DEBIT_NOTE', items: [line('Extra', 10)] })).status).toBe(400);
    expect(
      (await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, kind: 'DEBIT_NOTE', againstInvoiceId: debit.id, items: [line('Extra', 10)] })).status,
    ).toBe(400);

    // A credit note for a price adjustment on the invoice: Dr Sales Returns and Output GST / Cr Debtors; it settles the invoice.
    const credit = ok<CreditNote>(
      await api.post('/api/v1/credit-notes').send({ customerId: ctx.customerId, invoiceId: invoice.id, creditDate: today, reason: 'Price agreed lower', items: [line('Price adjustment', 100)] }),
    );
    expect(credit).toMatchObject({ amount: '118', appliedAmt: '118', status: 'APPLIED' });
    expect(credit.items.map((i) => [i.description, i.lineValue])).toEqual([['Price adjustment', '118']]);
    expect(await balance('sales_returns')).toBe('100.00');
    expect(await balance('debtors')).toBe('1298.00');
    const settled = ok<Invoice>(await api.get(`/api/v1/invoices/${invoice.id}`));
    expect(settled).toMatchObject({ creditedValue: '118', status: 'PARTIALLY_PAID' });
    // Applied credit cannot be voided.
    expect((await api.post(`/api/v1/credit-notes/${credit.id}/void`).send({ reason: 'test' })).status).toBe(409);

    // Both print: the debit note as a DEBIT NOTE, the credit note with its lines.
    const debitPdf = await api.get(`/api/v1/documents/invoice/${debit.id}/pdf`);
    expect(debitPdf.status).toBe(200);
    const creditPdf = await api.get(`/api/v1/credit-notes/${credit.id}/pdf`);
    expect(creditPdf.status).toBe(200);
    expect(creditPdf.headers['content-type']).toMatch(/pdf/);

    // A credit note on no invoice stays unapplied and can be voided, its voucher reversed.
    const loose = ok<CreditNote>(await api.post('/api/v1/credit-notes').send({ customerId: ctx.customerId, reason: 'Goodwill discount', items: [line('Discount', 50)] }));
    expect(loose).toMatchObject({ amount: '59', appliedAmt: '0', status: 'ISSUED' });
    expect(await balance('debtors')).toBe('1239.00');
    const voided = ok<CreditNote>(await api.post(`/api/v1/credit-notes/${loose.id}/void`).send({ reason: 'Raised twice' }));
    expect(voided.status).toBe('VOID');
    expect(await balance('debtors')).toBe('1298.00');
    expect(await balance('sales_returns')).toBe('100.00');

    const listed = ok<{ creditNumber: string }[]>(await api.get('/api/v1/credit-notes').query({ customer_id: ctx.customerId }));
    expect(listed.map((n) => n.creditNumber)).toEqual(expect.arrayContaining([credit.creditNumber, loose.creditNumber]));

    // Customer balances still agree with open invoices less unapplied credit.
    const health = ok<HealthRun>(await api.post('/api/v1/accounting/health/run'));
    expect(health.checks.find((c) => c.key === 'receivables_match')?.ok).toBe(true);
  });
});
