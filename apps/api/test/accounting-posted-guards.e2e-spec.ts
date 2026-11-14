import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { TenantBackupService } from '../src/modules/backup/tenant-backup.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/**
 * Guards on posted documents (accounting roadmap slice 2.6): once a document
 * has posted to the ledger of a company with active books, the database refuses
 * changes to the fields its voucher came from and refuses deleting it, while
 * status, tallies, voids and branding still change. Companies without active
 * books are untouched, and a replacing backup restore is refused.
 */
describe('Posted document guards (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const asCompany = <T>(companyId: string, fn: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, fn);

  it('freezes posted financial fields and refuses deletes, but only for companies with active books', async () => {
    if (!E2E_DB_ENABLED) return;
    const today = todayDateString();

    // Without active books: an invoice can still be edited and deleted directly (behaviour unchanged).
    const dark = await seedWorkflowMasterData(app);
    const darkInvoice = unwrap<{ id: string }>((await authed(app, dark.token).post('/api/v1/invoices').send({ shopId: dark.shopId, customerId: dark.customerId, totalValue: 50 }).expect(201)).body);
    await asCompany(dark.companyId, () => prisma.invoiceHeader.update({ where: { id: darkInvoice.id }, data: { totalValue: 55 } }));
    await asCompany(dark.companyId, () => prisma.invoiceHeader.delete({ where: { id: darkInvoice.id } }));

    // Active books.
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await activateBooks(app, ctx);
    const invoice = unwrap<{ id: string }>((await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 100, invoiceDate: today }).expect(201)).body);

    // The amount, the customer and the date are frozen; the message says why.
    await expect(asCompany(ctx.companyId, () => prisma.invoiceHeader.update({ where: { id: invoice.id }, data: { totalValue: 90 } }))).rejects.toThrow(
      /ACCOUNTING_POSTED_DOCUMENT: total_value of this invoice cannot change/,
    );
    await expect(asCompany(ctx.companyId, () => prisma.invoiceHeader.update({ where: { id: invoice.id }, data: { invoiceDate: new Date('2020-01-01') } }))).rejects.toThrow(/invoice_date/);
    await expect(asCompany(ctx.companyId, () => prisma.invoiceHeader.delete({ where: { id: invoice.id } }))).rejects.toThrow(/cannot be deleted/);

    // Print branding, a payment (status and paid value) still go through.
    await asCompany(ctx.companyId, () => prisma.invoiceHeader.update({ where: { id: invoice.id }, data: { brandingSnapshot: { version: 2 } } }));
    const payment = unwrap<{ id: string }>((await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 40, method: 'CASH' }).expect(201)).body);
    await expect(asCompany(ctx.companyId, () => prisma.paymentReceipt.update({ where: { id: payment.id }, data: { amount: 30 } }))).rejects.toThrow(/amount of this payment receipt/);
    await expect(asCompany(ctx.companyId, () => prisma.paymentReceipt.delete({ where: { id: payment.id } }))).rejects.toThrow(/cannot be deleted/);

    // A void (status) is allowed on an unpaid posted invoice.
    const other = unwrap<{ id: string }>((await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 25, invoiceDate: today }).expect(201)).body);
    await api.post(`/api/v1/invoices/${other.id}/void`).send({ reason: 'Raised twice' }).expect(201);

    // A replacing restore is refused while the books are active.
    await expect(app.get(TenantBackupService).applyTenantReplace(ctx.companyId, {} as never, ctx.user.id)).rejects.toThrow(/keeps its books/);
  });
});
