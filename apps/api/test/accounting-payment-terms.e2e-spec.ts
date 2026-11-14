import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Terms = { id: string; name: string; isActive: boolean; items: { portionPercent: string; creditDays: number }[] };
type Row = { dueDate: string; amount: string; paid: string; outstanding: string; terms: string | null };

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Payment terms, schedules, credit limits and modes of payment (accounting
 * roadmap slice 3.2): documents get schedules from their own, their party's or
 * the company's terms; settled money pays the earliest instalments; once the
 * books are active an invoice may not take a customer past their credit limit
 * without an approver's override; a mode of payment routes receipts made with
 * that method to its account.
 */
describe('Payment terms, credit limits and modes of payment (e2e)', () => {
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

  it('schedules documents, enforces credit limits and routes modes of payment', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);

    // Setting up the books gave the company starting terms and a Cash mode of payment.
    const terms = ok<Terms[]>(await api.get('/api/v1/accounting/payment-terms'));
    const byName = (name: string) => terms.find((t) => t.name === name)!;
    expect(terms.map((t) => t.name)).toEqual(expect.arrayContaining(['Net 30', '50% advance, 50% in 30 days']));
    expect(ok<{ name: string }[]>(await api.get('/api/v1/accounting/modes-of-payment')).map((m) => m.name)).toEqual(['Cash']);
    // Portions must add up to 100%; adding the defaults again adds nothing.
    expect((await api.post('/api/v1/accounting/payment-terms').send({ name: 'Bad', items: [{ portionPercent: 90, creditDays: 7 }] })).status).toBe(400);
    expect(ok<{ added: number }>(await api.post('/api/v1/accounting/payment-terms/defaults')).added).toBe(0);

    // The customer's own default: Net 30.
    await api.put('/api/v1/accounting/payment-terms/assignments').send({ partyType: 'CUSTOMER', partyId: ctx.customerId, paymentTermsTemplateId: byName('Net 30').id }).expect(200);
    const assigned = ok<{ partyId: string; template: { name: string } }[]>(await api.get('/api/v1/accounting/payment-terms/assignments').query({ partyType: 'CUSTOMER' }));
    expect(assigned).toEqual([expect.objectContaining({ partyId: ctx.customerId, template: expect.objectContaining({ name: 'Net 30' }) })]);
    const inv1 = ok<{ id: string; dueDate: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 1000, invoiceDate: today }));
    expect(inv1.dueDate.slice(0, 10)).toBe(addDays(today, 30));
    const schedule1 = ok<Row[]>(await api.get('/api/v1/accounting/payment-schedules').query({ documentType: 'INVOICE', documentId: inv1.id }));
    expect(schedule1).toEqual([expect.objectContaining({ dueDate: addDays(today, 30), amount: '1000.00', outstanding: '1000.00', terms: 'Net 30' })]);

    // Terms named on the invoice win; money settles the earliest instalment first.
    const split = byName('50% advance, 50% in 30 days');
    const inv2 = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 800, invoiceDate: today, paymentTermsTemplateId: split.id }));
    ok(await api.post('/api/v1/payments').send({ invoiceId: inv2.id, amount: 500, method: 'Cash' }));
    const schedule2 = ok<Row[]>(await api.get('/api/v1/accounting/payment-schedules').query({ documentType: 'INVOICE', documentId: inv2.id }));
    expect(schedule2.map((r) => [r.dueDate, r.amount, r.paid, r.outstanding])).toEqual([
      [today, '400.00', '400.00', '0.00'],
      [addDays(today, 30), '400.00', '100.00', '300.00'],
    ]);

    // The company default for suppliers gives a bill its schedule and due date.
    await api.patch('/api/v1/accounting/settings').send({ defaultSupplierTermsId: byName('Net 45').id }).expect(200);
    const supplier = await TenantContext.runWithSystemAccess(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: today,
        shopId: ctx.shopId,
        supplierName: supplier.supplierName,
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 2, purchaseRate: 50 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const bill = ok<{ id: string; dueDate: string }>(await api.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).send({ supplierId: ctx.supplierId, billDate: today }));
    expect(bill.dueDate.slice(0, 10)).toBe(addDays(today, 45));
    expect(ok<Row[]>(await api.get('/api/v1/accounting/payment-schedules').query({ documentType: 'SUPPLIER_BILL', documentId: bill.id })).map((r) => r.amount)).toEqual(['100.00']);

    // Credit limit: owed 1000 + 300 = 1300; a limit of 2000 refuses an invoice of 800, unless an approver overrides.
    await TenantContext.runWithSystemAccess(() => prisma.customer.update({ where: { id: ctx.customerId }, data: { creditLimit: 2000 } }));
    const over = await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 800, invoiceDate: today });
    expect(over.status).toBe(409);
    expect(JSON.stringify(over.body)).toMatch(/over their credit limit of 2000.00/);
    ok(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 700, invoiceDate: today }));
    ok(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 800, invoiceDate: today, overrideCreditLimit: true }));

    // Modes of payment: UPI receipts land in their own clearing account; a mode needs a cash or bank account.
    const upiClearing = ok<{ id: string }>(await api.post('/api/v1/accounting/accounts').send({ parentId: accounts.bank_accounts, code: '1122', name: 'UPI Clearing', accountType: 'BANK' }));
    expect((await api.post('/api/v1/accounting/modes-of-payment').send({ name: 'UPI', type: 'BANK', accountId: accounts.sales })).status).toBe(400);
    ok(await api.post('/api/v1/accounting/modes-of-payment').send({ name: 'UPI', type: 'BANK', accountId: upiClearing.id }));
    ok(await api.post('/api/v1/payments').send({ invoiceId: inv1.id, amount: 250, method: 'upi' }));
    expect(await accountBalance(app, ctx.companyId, upiClearing.id)).toBe('250.00');

    // Inactive terms cannot be assigned.
    const net15 = byName('Net 15');
    ok(await api.put(`/api/v1/accounting/payment-terms/${net15.id}`).send({ name: 'Net 15', isActive: false, items: [{ portionPercent: 100, creditDays: 15 }] }));
    expect((await api.put('/api/v1/accounting/payment-terms/assignments').send({ partyType: 'SUPPLIER', partyId: ctx.supplierId, paymentTermsTemplateId: net15.id })).status).toBe(400);
  });
});
