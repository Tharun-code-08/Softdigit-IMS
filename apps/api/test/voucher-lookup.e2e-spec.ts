import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Line = { account: { code: string; name: string }; party: string | null; debit: string; credit: string };
type Summary = { id: string; sourceEvent: string; reference: string | null; reversesVoucherId: string | null; reversedByVoucherId: string | null };
type Vouchers = { sourceType: string; sourceId: string; live: (Summary & { lines: Line[] }) | null; vouchers: Summary[] };

/**
 * Apps plan S10: a document's vouchers by source, ledger lines that name their
 * voucher and document, and the payment detail endpoints.
 */
describe('Voucher lookup and ledger line ids (e2e)', () => {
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

  it("finds an invoice's voucher and its reversal, links ledger lines to documents, and opens payments", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);

    const invoice = ok<{ id: string; invoiceNumber: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 1000, invoiceDate: today, dueDate: today }));
    const posted = ok<Vouchers>(await api.get('/api/v1/accounting/vouchers').query({ sourceType: 'invoice', sourceId: invoice.id }));
    expect(posted).toMatchObject({ sourceType: 'INVOICE', sourceId: invoice.id });
    expect(posted.live).not.toBeNull();
    expect(posted.live!.reference).toBe(invoice.invoiceNumber);
    const debits = posted.live!.lines.reduce((s, l) => s + Number(l.debit), 0);
    const credits = posted.live!.lines.reduce((s, l) => s + Number(l.credit), 0);
    expect(debits).toBeCloseTo(1000, 2);
    expect(credits).toBeCloseTo(debits, 2);

    // A receipt and its detail endpoint; the party ledger names each line's voucher and document.
    const receipt = ok<{ id: string }>(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 300, method: 'NEFT' }));
    const detail = ok<{ id: string; invoice: { id: string; customer: { id: string } } }>(await api.get(`/api/v1/payments/${receipt.id}`));
    expect(detail).toMatchObject({ id: receipt.id, invoice: { id: invoice.id, customer: { id: ctx.customerId } } });
    const ledger = ok<{ lines: { voucherId: string; sourceId: string; sourceType: string }[] }>(await api.get('/api/v1/accounting/reports/party-ledger').query({ partyType: 'CUSTOMER', partyId: ctx.customerId }));
    expect(ledger.lines.map((l) => [l.sourceType, l.sourceId])).toEqual(expect.arrayContaining([['INVOICE', invoice.id], ['PAYMENT_RECEIPT', receipt.id]]));
    expect(ledger.lines.every((l) => /^[0-9a-f-]{36}$/.test(l.voucherId))).toBe(true);

    // Apps plan S11a: the invoice detail carries its related documents for the invoice page.
    ok(await api.post('/api/v1/credit-notes').send({ customerId: ctx.customerId, invoiceId: invoice.id, reason: 'Damaged', items: [{ description: 'Discount', quantity: 1, unitPrice: 50 }] }));
    const full = ok<{ payments: { id: string }[]; creditNotes: { creditNumber: string }[]; ewayBills: unknown[]; debitNotes: unknown[]; againstInvoice: unknown }>(await api.get(`/api/v1/invoices/${invoice.id}`));
    expect(full.payments.map((p) => p.id)).toContain(receipt.id);
    expect(full.creditNotes).toHaveLength(1);
    expect(full).toMatchObject({ ewayBills: [], debitNotes: [], againstInvoice: null });

    // The general ledger lines name their document too.
    const gl = ok<{ lines: { sourceType: string; sourceId: string }[] }>(await api.get('/api/v1/accounting/reports/general-ledger').query({ accountId: accounts.debtors }));
    expect(gl.lines.map((l) => l.sourceId)).toEqual(expect.arrayContaining([invoice.id, receipt.id]));

    // Voiding the receipt is not possible here; voiding a fresh invoice reverses its voucher.
    const second = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 50, invoiceDate: today }));
    ok(await api.post(`/api/v1/invoices/${second.id}/void`).send({ reason: 'Entered twice' }));
    const voided = ok<Vouchers>(await api.get('/api/v1/accounting/vouchers').query({ sourceType: 'INVOICE', sourceId: second.id }));
    expect(voided.live).toBeNull();
    expect(voided.vouchers.length).toBe(2);
    expect(voided.vouchers[0].reversedByVoucherId).toBe(voided.vouchers[1].id);
    expect(voided.vouchers[1].reversesVoucherId).toBe(voided.vouchers[0].id);

    // Supplier payment detail.
    const bill = ok<{ id: string }>(
      await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: uniqueCode('VL'), items: [{ description: 'Rent', accountId: accounts.office_rent, quantity: 1, unitCost: 800, gstRate: 0 }] }),
    );
    const paid = ok<{ id: string }>(await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 800, paymentDate: today, method: 'BANK' }));
    expect(ok<{ id: string; supplierBill: { id: string } }>(await api.get(`/api/v1/supplier-payments/${paid.id}`))).toMatchObject({ id: paid.id, supplierBill: { id: bill.id } });

    // Bad input is refused.
    expect((await api.get('/api/v1/accounting/vouchers').query({ sourceType: 'INVOICE', sourceId: 'nope' })).status).toBe(400);
    expect((await api.get('/api/v1/payments/not-a-uuid')).status).toBe(400);
  });
});
