import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Line = { account: { code: string }; party: string | null; debit: string; credit: string };
type Preview = { document: { number: string }; kind: string; current: Line[]; proposed: Line[]; canRepost: boolean; problem: string | null };
type Repost = { id: string; kind: string; documentNumber: string; voucherId: string; reversedVoucherId: string | null };
type Run = { checks: { key: string; ok: boolean }[] };

/**
 * Reposting (accounting roadmap slice 8.2b): a missing voucher posted, a voucher posted again with the books' current
 * accounts (the old one reversed, both on the document's date), and a later void or reversal undoing the repost.
 */
describe('Reposting vouchers (e2e)', () => {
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
  const flat = (lines: Line[]) => lines.map((l) => [l.account.code, l.debit, l.credit]);

  it('posts a missing voucher, reposts with current accounts, and a later reversal undoes the repost', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const bank1 = ok<{ id: string; code: string }[]>(await api.get('/api/v1/accounting/accounts')).find((a) => a.code === '1121')!.id;

    // 1. An invoice that reached the database without its voucher: named by the health check, then posted.
    const stray = await asSystem(() =>
      prisma.invoiceHeader.create({ data: { invoiceNumber: uniqueCode('INV-X'), invoiceDate: new Date(`${today}T00:00:00.000Z`), customerId: ctx.customerId, shopId: ctx.shopId, totalValue: 250, status: 'ISSUED', currency: 'INR' } }),
    );
    const missing = ok<Preview>(await api.get(`/api/v1/accounting/reposts/preview?documentType=INVOICE&number=${stray.invoiceNumber}`));
    expect([missing.kind, missing.canRepost, missing.current]).toEqual(['POSTED_MISSING', true, []]);
    expect(flat(missing.proposed)).toEqual([
      ['1111', '250.00', '0.00'],
      ['4101', '0.00', '250.00'],
    ]);
    expect((await api.post('/api/v1/accounting/reposts').send({ documentType: 'INVOICE', documentId: stray.id, reason: 'x' })).status).toBe(400);
    const posted = ok<Repost>(await api.post('/api/v1/accounting/reposts').send({ documentType: 'INVOICE', documentId: stray.id, reason: 'Imported without its voucher' }));
    expect([posted.kind, posted.reversedVoucherId]).toEqual(['POSTED_MISSING', null]);
    expect(ok<unknown[]>(await api.get('/api/v1/accounting/health/missing-vouchers'))).toEqual([]);
    const health = ok<Run>(await api.post('/api/v1/accounting/health/run'));
    expect(health.checks.filter((c) => ['vouchers_complete', 'receivables_match'].includes(c.key)).map((c) => c.ok)).toEqual([true, true]);
    // Its voucher now posts exactly this: nothing to repost.
    const same = ok<Preview>(await api.get(`/api/v1/accounting/reposts/preview?documentType=INVOICE&documentId=${stray.id}`));
    expect([same.kind, same.canRepost, same.problem]).toEqual(['REPOSTED', false, 'its voucher already posts exactly this, so nothing would change']);
    expect((await api.post('/api/v1/accounting/reposts').send({ documentType: 'INVOICE', documentId: stray.id, reason: 'Again' })).status).toBe(409);

    // 2. A receipt and a supplier payment by UPI go to the first bank account: UPI had no mode of payment of its own.
    const invoice = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ description: 'Supply', quantity: 1, unitPrice: 1000, gstRate: 0 }] }));
    const receipt = ok<{ id: string; receiptNumber: string }>(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 400, method: 'UPI' }));
    const bill = ok<{ id: string }>(
      await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: uniqueCode('RP'), items: [{ description: 'Rent', accountId: accounts.office_rent, quantity: 1, unitCost: 500, gstRate: 0 }] }),
    );
    const payment = ok<{ id: string; paymentNumber: string }>(await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 200, method: 'UPI' }));
    expect(await accountBalance(app, ctx.companyId, bank1)).toBe('200.00');

    // UPI now settles through a second bank account.
    const bank2 = ok<{ id: string }>(await api.post('/api/v1/accounting/accounts').send({ parentId: accounts.bank_accounts, code: '1122', name: 'UPI collections', accountType: 'BANK' })).id;
    ok(await api.post('/api/v1/accounting/modes-of-payment').send({ name: 'UPI', type: 'BANK', accountId: bank2 }));

    // The receipt's preview shows the bank changing; reposted, the old voucher is reversed and a new one posted.
    const change = ok<Preview>(await api.get(`/api/v1/accounting/reposts/preview?documentType=PAYMENT_RECEIPT&number=${receipt.receiptNumber}`));
    expect([change.kind, change.canRepost]).toEqual(['REPOSTED', true]);
    expect(flat(change.current)).toEqual([
      ['1111', '0.00', '400.00'],
      ['1121', '400.00', '0.00'],
    ]);
    expect(flat(change.proposed)).toEqual([
      ['1111', '0.00', '400.00'],
      ['1122', '400.00', '0.00'],
    ]);
    const reposted = ok<Repost>(await api.post('/api/v1/accounting/reposts').send({ documentType: 'PAYMENT_RECEIPT', documentId: receipt.id, reason: 'UPI settles into the collections account' }));
    expect(reposted.kind).toBe('REPOSTED');
    expect(reposted.reversedVoucherId).toBeTruthy();
    expect([await accountBalance(app, ctx.companyId, bank1), await accountBalance(app, ctx.companyId, bank2)]).toEqual(['-200.00', '400.00']);
    const vouchers = await asSystem(() => prisma.glVoucher.findMany({ where: { companyId: ctx.companyId, sourceType: 'PAYMENT_RECEIPT', sourceId: receipt.id }, select: { sourceEvent: true, postingDate: true }, orderBy: { createdAt: 'asc' } }));
    expect(vouchers.map((v) => [v.sourceEvent, v.postingDate.toISOString().slice(0, 10)])).toEqual([
      ['POST', today],
      ['REVERSE:POST', today],
      ['REPOST:1', today],
    ]);

    // 3. The supplier payment reposted the same way; reversing the payment afterwards undoes the repost, not the original.
    ok<Repost>(await api.post('/api/v1/accounting/reposts').send({ documentType: 'SUPPLIER_PAYMENT', documentId: payment.id, reason: 'UPI pays from the collections account' }));
    expect([await accountBalance(app, ctx.companyId, bank1), await accountBalance(app, ctx.companyId, bank2)]).toEqual(['0.00', '200.00']);
    ok(await api.post(`/api/v1/supplier-payments/${payment.id}/reverse`).send({ reason: 'Paid twice' }));
    expect([await accountBalance(app, ctx.companyId, bank1), await accountBalance(app, ctx.companyId, bank2)]).toEqual(['0.00', '400.00']);
    expect(ok<Run>(await api.post('/api/v1/accounting/health/run')).checks.find((c) => c.key === 'ledger_balanced')?.ok).toBe(true);
    // A reversed payment is not reposted.
    const reversed = ok<Preview>(await api.get(`/api/v1/accounting/reposts/preview?documentType=SUPPLIER_PAYMENT&documentId=${payment.id}`));
    expect([reversed.canRepost, reversed.problem]).toEqual([false, 'it was reversed']);

    // 4. A void undoes a reposted invoice: an invoice reposted to the current accounts (here unchanged, so refused) …
    const voided = ok<{ id: string; invoiceNumber: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ description: 'Mistake', quantity: 1, unitPrice: 75, gstRate: 0 }] }));
    ok(await api.post(`/api/v1/invoices/${voided.id}/void`).send({ reason: 'Raised in error' }));
    const voidPreview = ok<Preview>(await api.get(`/api/v1/accounting/reposts/preview?documentType=INVOICE&documentId=${voided.id}`));
    expect([voidPreview.canRepost, voidPreview.problem]).toEqual([false, 'it is void']);
    const refused = await api.post('/api/v1/accounting/reposts').send({ documentType: 'INVOICE', documentId: voided.id, reason: 'Try anyway' });
    expect(refused.status).toBe(409);
    expect(messageOf(refused)).toMatch(/cannot be reposted: it is void/);

    // Unknown documents, and another company's, are not found.
    expect((await api.get('/api/v1/accounting/reposts/preview?documentType=CREDIT_NOTE&number=CN-NOPE')).status).toBe(404);
    const other = await seedWorkflowMasterData(app);
    await activateBooks(app, other);
    expect((await authed(app, other.token).get(`/api/v1/accounting/reposts/preview?documentType=PAYMENT_RECEIPT&documentId=${receipt.id}`)).status).toBe(404);

    // The history, newest first.
    const history = ok<{ kind: string; documentNumber: string }[]>(await api.get('/api/v1/accounting/reposts'));
    expect(history.map((h) => [h.kind, h.documentNumber])).toEqual([
      ['REPOSTED', payment.paymentNumber],
      ['REPOSTED', receipt.receiptNumber],
      ['POSTED_MISSING', stray.invoiceNumber],
    ]);
  });
});
