import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Run = { id: string; sent: number; skipped: number; failed: number; items: { customerId: string; status: string; detail: string | null; closingBalance: string; recipient: string | null }[] };
type Request = { id: string; status: string; amount: string; invoiceNumber: string; invoiceOpen: string };

/**
 * Statement runs and payment requests (accounting roadmap slice 3.4b): every
 * customer with something to report gets their statement PDF by email (or is
 * skipped, with the reason kept); a payment request asks a customer to pay an
 * invoice and reads as paid once the invoice is.
 */
describe('Statement runs and payment requests (e2e)', () => {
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

  it('emails statements, keeps each outcome, and tracks payment requests to paid', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const setEmail = (email: string | null) => TenantContext.runWithSystemAccess(() => prisma.customer.update({ where: { id: ctx.customerId }, data: { email } }));
    await setEmail('accounts@customer.test');
    const invoice = ok<{ id: string; invoiceNumber: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 1000, invoiceDate: today }));

    // One statement as a PDF.
    const pdf = await api.get(`/api/v1/accounting/statements/${ctx.customerId}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);

    // A supplier's statement as a PDF too (mobile roadmap A13), after a bill from them.
    ok(await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: `SUP-${Date.now()}`, items: [{ description: 'Packing boxes', accountId: accounts.office_rent, quantity: 1, unitCost: 500, gstRate: 0 }] }));
    const supplierPdf = await api.get(`/api/v1/accounting/statements/suppliers/${ctx.supplierId}/pdf`);
    expect(supplierPdf.status).toBe(200);
    expect(supplierPdf.headers['content-type']).toMatch(/pdf/);
    expect(supplierPdf.headers['content-disposition']).toContain(`${today}.pdf`);
    expect(Number(supplierPdf.headers['content-length'])).toBeGreaterThan(1000);
    expect((await api.get('/api/v1/accounting/statements/suppliers/00000000-0000-4000-8000-000000000000/pdf')).status).toBe(404);

    // A run emails the customer their statement.
    const run = ok<Run>(await api.post('/api/v1/accounting/statement-runs').send({ shopId: ctx.shopId }));
    expect(run).toMatchObject({ sent: 1, failed: 0 });
    expect(run.items.find((i) => i.customerId === ctx.customerId)).toMatchObject({ status: 'SENT', recipient: 'accounts@customer.test', closingBalance: '1000.00' });
    // The statement is in the workspace's email log, with who sent it and how.
    const logged = (entityType: string) => TenantContext.runWithSystemAccess(() => prisma.documentEmailOutbox.findMany({ where: { companyId: ctx.companyId, entityType } }));
    const statements = await logged('statement');
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ recipient: 'accounts@customer.test', templateId: 'customer_statement', status: 'SENT', failureCode: null, processingAt: null });
    expect(statements[0].senderMode).toBeTruthy();
    // Without an email address the customer is skipped, and the reason kept.
    await setEmail(null);
    const second = ok<Run>(await api.post('/api/v1/accounting/statement-runs').send({ shopId: ctx.shopId }));
    expect(second.items.find((i) => i.customerId === ctx.customerId)).toMatchObject({ status: 'SKIPPED', detail: 'No email address' });
    const runs = ok<{ id: string }[]>(await api.get('/api/v1/accounting/statement-runs'));
    expect(runs.slice(0, 2).map((r) => r.id)).toEqual([second.id, run.id]);

    // A payment request needs a recipient, and asks for at most what is open.
    expect((await api.post('/api/v1/accounting/payment-requests').send({ invoiceId: invoice.id })).status).toBe(400);
    await setEmail('accounts@customer.test');
    expect((await api.post('/api/v1/accounting/payment-requests').send({ invoiceId: invoice.id, amount: 1000.01 })).status).toBe(400);
    const part = ok<Request>(await api.post('/api/v1/accounting/payment-requests').send({ invoiceId: invoice.id, amount: 400, message: 'UPI: shop@okbank' }));
    expect(part).toMatchObject({ status: 'OPEN', amount: '400.00', invoiceNumber: invoice.invoiceNumber, invoiceOpen: '1000.00' });
    expect(await logged('payment-request')).toEqual([expect.objectContaining({ entityId: invoice.id, recipient: 'accounts@customer.test', status: 'SENT' })]);
    const extra = ok<Request>(await api.post('/api/v1/accounting/payment-requests').send({ invoiceId: invoice.id }));
    expect(extra.amount).toBe('1000.00');
    const cancelled = ok<Request>(await api.post(`/api/v1/accounting/payment-requests/${extra.id}/cancel`).send({}));
    expect(cancelled.status).toBe('CANCELLED');
    expect((await api.post(`/api/v1/accounting/payment-requests/${extra.id}/cancel`).send({})).status).toBe(409);

    // Paid in full: the open request reads as paid.
    ok(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 1000, method: 'Cash' }));
    const requests = ok<Request[]>(await api.get('/api/v1/accounting/payment-requests').query({ invoiceId: invoice.id }));
    expect(requests.map((r) => [r.id, r.status]).sort()).toEqual([[part.id, 'PAID'], [extra.id, 'CANCELLED']].sort());
    // No more requests on a paid invoice.
    expect((await api.post('/api/v1/accounting/payment-requests').send({ invoiceId: invoice.id })).status).toBe(409);
  });
});
