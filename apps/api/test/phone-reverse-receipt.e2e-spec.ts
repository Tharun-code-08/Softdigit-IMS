import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { receive } from './helpers/report-fixture';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Receipt = { id: string; receiptNumber: string };
type Bill = { id: string; invoiceNumber: string; status: string; paidValue: string; payments?: { id: string; reversedAt: string | null }[] };
type Reversal = { ok: boolean; reversedPaymentId: string; invoiceId: string; paidValue: string; status: string };

/**
 * A customer receipt is taken back: it stays with its number, its invoice is owed again, and nothing that adds up
 * money received counts it any more.
 */
describe('Phone: reversing a customer receipt (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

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
  const refusal = (res: Response) => [res.status, (res.body as { error?: { code?: string } }).error?.code];
  type Api = ReturnType<typeof authed>;

  async function person(ctx: WorkflowContext, role: RoleName): Promise<Api> {
    const email = `${uniqueCode(role).toLowerCase()}@e2e.local`;
    await asSystem(async () => {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
      await prisma.user.create({ data: { name: role, email, passwordHash: await bcrypt.hash('E2eUser@123', 4), roleId, shopId: ctx.shopId, isActive: true } });
    });
    return authed(app, (await login(app, email, 'E2eUser@123')).accessToken);
  }
  const reverse = (as: Api, receipt: { id: string }, reason = 'Entered twice') => as.post(`/api/v1/payments/${receipt.id}/reverse`).send({ reason });
  const billOf = async (api: Api, ctx: WorkflowContext, totalValue: number, invoiceDate = todayDateString()) => ok<Bill>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue, invoiceDate }));
  const pay = async (api: Api, invoice: { id: string }, amount: number, method: string, receiptDate?: string) => ok<Receipt>(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount, method, receiptDate }));

  it('owes the invoice again, and every figure of money received agrees', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    ok(await api.post('/api/v1/store-closings').send({ shopId: ctx.shopId, openingCash: 10 }));
    const invoice = await billOf(api, ctx, 100);
    const cash = await pay(api, invoice, 40, 'CASH');
    await pay(api, invoice, 60, 'UPI');

    /** Every place that adds up what customers paid. */
    const figures = async () => {
      const statement = ok<{ closingBalance: number; entries: { reference: string }[] }>(await api.get(`/api/v1/statements/customers/${ctx.customerId}`));
      const overview = ok<{ receivables: { open: string; settledThisMonth: string } }>(await api.get('/api/v1/finance/overview'));
      const [day] = ok<{ paymentTotals: Record<string, number>; expectedCash: string }[]>(await api.get('/api/v1/store-closings').query({ shop_id: ctx.shopId }));
      const sales = ok<{ data: { rows: { cash_received: string; upi_received: string }[] } }>(await api.get('/api/v1/reports/enterprise').query({ type: 'daily-sales', date_from: today, date_to: today }));
      const home = ok<{ financial: { cashAvailable: number } }>(await api.get('/api/v1/dashboard/executive'));
      const receivables = ok<Bill>(await api.get(`/api/v1/invoices/${invoice.id}`));
      return {
        invoice: [receivables.status, Number(receivables.paidValue)],
        statement: [statement.closingBalance, statement.entries.some((row) => row.reference === cash.receiptNumber)],
        overview: [overview.receivables.open, overview.receivables.settledThisMonth],
        closing: [day.paymentTotals, Number(day.expectedCash)],
        dailySales: sales.data.rows.map((row) => [Number(row.cash_received), Number(row.upi_received)]),
        home: home.financial.cashAvailable,
      };
    };
    expect(await figures()).toEqual({
      invoice: ['PAID', 100], statement: [0, true], overview: ['0.00', '100.00'], closing: [{ CASH: 40, UPI: 60 }, 50], dailySales: [[40, 60]], home: 100,
    });

    const accountant = await person(ctx, RoleName.ACCOUNTANT);
    expect(ok<Reversal>(await reverse(accountant, cash, ' Entered twice '))).toEqual({ ok: true, reversedPaymentId: cash.id, invoiceId: invoice.id, paidValue: '60', status: 'PARTIALLY_PAID' });
    expect(await figures()).toEqual({
      invoice: ['PARTIALLY_PAID', 60], statement: [40, false], overview: ['40.00', '60.00'], closing: [{ UPI: 60 }, 10], dailySales: [[0, 60]], home: 60,
    });

    // The receipt is kept, and says so wherever it is shown.
    expect(ok<object>(await api.get(`/api/v1/payments/${cash.id}`))).toMatchObject({ receiptNumber: cash.receiptNumber, reversedAt: expect.any(String), reversalReason: 'Entered twice' });
    const listed = ok<(Receipt & { reversedAt: string | null })[]>(await api.get('/api/v1/payments').query({ invoice_id: invoice.id }));
    expect(listed.filter((row) => row.reversedAt).map((row) => row.id)).toEqual([cash.id]);
    expect(ok<Bill>(await api.get(`/api/v1/invoices/${invoice.id}`)).payments?.filter((row) => row.reversedAt).map((row) => row.id)).toEqual([cash.id]);
    const trail = await asSystem(() => prisma.auditLog.findMany({ where: { companyId: ctx.companyId, entityType: 'PAYMENT_RECEIPT', entityId: cash.id, action: 'UPDATE' } }));
    expect(trail).toHaveLength(1);
    expect(trail[0].newValues).toMatchObject({ reversed: true, reason: 'Entered twice' });

    // Once only, and it goes to nobody.
    expect(refusal(await reverse(accountant, cash))).toEqual([409, 'ALREADY_REVERSED']);
    const sent = await api.post(`/api/v1/payments/${cash.id}/send`).send({ to: 'anand@e2e.local' });
    expect([sent.status, JSON.stringify(sent.body)]).toEqual([400, expect.stringContaining('A reversed receipt cannot be sent')]);
    expect(Number(ok<Bill>(await api.get(`/api/v1/invoices/${invoice.id}`)).paidValue)).toBe(60);

    // The invoice takes the right payment after the wrong one.
    await pay(api, invoice, 40, 'CASH');
    expect(ok<Bill>(await api.get(`/api/v1/invoices/${invoice.id}`))).toMatchObject({ status: 'PAID' });
  });

  it('is for those who keep the books, in their company, with a reason', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const invoice = await billOf(owner, ctx, 100);
    // Whoever runs the stock may record a receipt, and does not take one back.
    const manager = await person(ctx, RoleName.INVENTORY_MANAGER);
    const receipt = await pay(manager, invoice, 100, 'CASH');
    expect((await reverse(manager, receipt)).status).toBe(403);
    const stranger = await seedWorkflowMasterData(app);
    expect([403, 404]).toContain((await reverse(authed(app, stranger.token), receipt)).status);
    for (const body of [{}, { reason: 'no' }, { reason: '  a  ' }, { reason: 'x'.repeat(501) }]) expect((await owner.post(`/api/v1/payments/${receipt.id}/reverse`).send(body)).status).toBe(400);
    expect((await reverse(owner, { id: randomUUID() })).status).toBe(404);
    expect(ok<Bill>(await owner.get(`/api/v1/invoices/${invoice.id}`)).status).toBe('PAID');

    // With nothing paid it is an issued invoice again, which may be voided.
    expect(ok<Reversal>(await reverse(owner, receipt))).toMatchObject({ paidValue: '0', status: 'ISSUED' });
    expect(ok<Bill>(await owner.post(`/api/v1/invoices/${invoice.id}/void`).send({ reason: 'Wrong customer' })).status).toBe('VOID');
  });

  it('lets one of two at once through', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const invoice = await billOf(api, ctx, 100);
    const receipt = await pay(api, invoice, 30, 'CASH');
    await pay(api, invoice, 50, 'CASH');
    const answers = await Promise.all([reverse(api, receipt), reverse(api, receipt)]);
    expect(answers.map((res) => res.status).sort()).toEqual([201, 409]);
    expect(Number(ok<Bill>(await api.get(`/api/v1/invoices/${invoice.id}`)).paidValue)).toBe(50);
  });

  it('leaves a counter sale and a bill whose money was handed back to the return', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await asSystem(() => prisma.product.update({ where: { id: ctx.productId }, data: { sellingPrice: 50 } }));
    await receive(app, ctx, ctx.productId, 5, 10);
    const sale = ok<{ invoice: { id: string } }>(await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, lines: [{ productId: ctx.productId, quantity: 1 }], payments: [{ method: 'CASH', amount: 50 }] }));
    const ofSale = await asSystem(() => prisma.paymentReceipt.findFirstOrThrow({ where: { invoiceId: sale.invoice.id } }));
    expect(refusal(await reverse(api, ofSale))).toEqual([400, 'TILL_BILL']);

    const invoice = await billOf(api, ctx, 100);
    const [first, second] = [await pay(api, invoice, 70, 'CASH'), await pay(api, invoice, 30, 'CASH')];
    const day = new Date(todayDateString());
    await asSystem(async () => {
      const party = { shopId: ctx.shopId, customerId: ctx.customerId, invoiceId: invoice.id };
      const back = await prisma.customerReturn.create({ data: { ...party, returnNumber: uniqueCode('CR'), returnDate: day, status: 'POSTED' } });
      const note = await prisma.creditNote.create({ data: { ...party, creditNumber: uniqueCode('CN'), creditDate: day, returnId: back.id, status: 'APPLIED', amount: 50, appliedAmt: 50 } });
      await prisma.customerRefund.create({ data: { ...party, companyId: ctx.companyId, returnId: back.id, creditNoteId: note.id, amount: 50, method: 'CASH', refundDate: day } });
    });
    // 50 was handed back: 30 would stay paid without the first receipt, 70 without the second.
    expect(refusal(await reverse(api, first))).toEqual([400, 'MONEY_HANDED_BACK']);
    expect(ok<Reversal>(await reverse(api, second))).toMatchObject({ paidValue: '70' });
  });

  it('corrects the books today, also for a receipt from before them', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const dayBefore = new Date(Date.parse(todayDateString()) - 86_400_000).toISOString().slice(0, 10);
    const earlier: { receipt?: Receipt } = {};
    const { accounts } = await activateBooks(app, ctx, {
      beforeActivate: async () => {
        earlier.receipt = await pay(api, await billOf(api, ctx, 500, dayBefore), 200, 'CASH', dayBefore);
      },
    });
    const balances = async () => [await accountBalance(app, ctx.companyId, accounts.cash), await accountBalance(app, ctx.companyId, accounts.debtors)];
    const invoice = await billOf(api, ctx, 100);
    const receipt = await pay(api, invoice, 100, 'CASH');
    expect(await balances()).toEqual(['100.00', '0.00']);

    ok(await reverse(api, receipt));
    expect(await balances()).toEqual(['0.00', '100.00']);
    const vouchers = await asSystem(() => prisma.glVoucher.findMany({ where: { companyId: ctx.companyId, sourceType: 'PAYMENT_RECEIPT', sourceId: receipt.id }, orderBy: { createdAt: 'asc' } }));
    expect(vouchers.map((row) => Boolean(row.reversesVoucherId))).toEqual([false, true]);
    expect(vouchers[1].postingDate.toISOString().slice(0, 10)).toBe(todayDateString());

    // Nothing of the earlier one was ever posted, so its opposite is.
    ok(await reverse(api, earlier.receipt!));
    expect(await balances()).toEqual(['-200.00', '300.00']);

    // A receipt that a payment entry made is undone on the entry.
    const entry = ok<{ id: string }>(
      await api.post('/api/v1/accounting/payment-entries').send({ paymentType: 'RECEIVE', partyId: ctx.customerId, method: 'Cash', amount: 100, allocations: [{ documentType: 'INVOICE', documentId: invoice.id, amount: 100 }] }),
    );
    const ofEntry = await asSystem(() => prisma.paymentReceipt.findFirstOrThrow({ where: { paymentEntryId: entry.id } }));
    expect(refusal(await reverse(api, ofEntry))).toEqual([409, 'MADE_BY_PAYMENT_ENTRY']);
    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);
  });
});
