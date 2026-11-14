import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * The sales side (accounting roadmap Phase 2.4): with active books an invoice
 * puts the customer in debit against sales and output GST, a receipt brings
 * the money into Bank or Cash, a void undoes the invoice, a POS sale posts its
 * invoice and payments, and a credit note reverses sales and GST. The
 * customer's ledger lines add up to their open invoices less unapplied credit.
 */
describe('Sales vouchers (e2e)', () => {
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
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  async function posSale(ctx: WorkflowContext, quantity: number) {
    const api = authed(app, ctx.token);
    const lines = [{ productId: ctx.productId, quantity }];
    const probe = await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: 0.01 }] });
    const total = Number(JSON.stringify(probe.body).match(/invoice total \(([\d.]+)\)/)?.[1]);
    return ok<{ invoice: { id: string; totalValue: string; customerId: string } }>(
      await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: total }] }),
    ).invoice;
  }

  it('posts nothing for a company whose books are not active', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const invoice = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 100 }));
    ok(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 40, method: 'BANK' }));
    expect(await asSystem(() => prisma.glVoucher.count({ where: { companyId: ctx.companyId } }))).toBe(0);
  });

  it('posts invoices, receipts, voids, POS sales and credit notes, and the customer ledger matches the open invoices', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const bal = (key: string) => accountBalance(app, ctx.companyId, accounts[key]);
    const bank = await asSystem(() => prisma.glAccount.findFirstOrThrow({ where: { companyId: ctx.companyId, code: '1121' } }));

    // A manual invoice of 1000 (no GST on it) → Dr Debtors / Cr Sales.
    const invoice = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 1000, invoiceDate: today }));
    expect(await bal('debtors')).toBe('1000.00');
    expect(await bal('sales')).toBe('-1000.00');
    const debtorLine = await asSystem(() =>
      prisma.glEntry.findFirst({ where: { companyId: ctx.companyId, accountId: accounts.debtors, voucher: { sourceType: 'INVOICE', sourceId: invoice.id } } }),
    );
    expect(debtorLine).toMatchObject({ partyType: 'CUSTOMER', partyId: ctx.customerId, shopId: ctx.shopId });

    // 400 received by bank.
    ok(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 400, method: 'BANK', receiptDate: today }));
    expect(await accountBalance(app, ctx.companyId, bank.id)).toBe('400.00');
    expect(await bal('debtors')).toBe('600.00');

    // An invoice of 250, voided: undone.
    const wrong = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 250, invoiceDate: today }));
    expect(await bal('debtors')).toBe('850.00');
    ok(await api.post(`/api/v1/invoices/${wrong.id}/void`).send({ reason: 'Raised for the wrong customer' }));
    expect(await bal('debtors')).toBe('600.00');

    // A sales order invoiced: its own CGST/SGST go to output tax.
    const so = ok<{ id: string; totalValue: string; totalCgst: string; totalSgst: string; totalIgst: string }>(
      await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: today, customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 2, uom: 'PCS', unitPrice: 50, taxRate: 0.18 }] }),
    );
    ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`));
    ok(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, salesOrderId: so.id, totalValue: Number(so.totalValue), invoiceDate: today }));
    const soTax = Number(so.totalCgst) + Number(so.totalSgst) + Number(so.totalIgst);
    expect(soTax).toBeGreaterThan(0);
    const outputTax = async () =>
      Number(await bal('output_cgst')) + Number(await bal('output_sgst')) + Number(await bal('output_igst'));
    expect((await outputTax()).toFixed(2)).toBe((-soTax).toFixed(2));

    // A POS sale: invoice and cash payment both post, so the customer nets to zero for it.
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: today,
        shopId: ctx.shopId,
        supplierName: 'Sales Supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 5 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const debtorsBeforePos = await bal('debtors');
    const sale = await posSale(ctx, 2);
    expect(await bal('debtors')).toBe(debtorsBeforePos);
    expect(await bal('cash')).toBe(Number(sale.totalValue).toFixed(2));

    // A return of one unit from the POS sale: a credit note reverses sales and GST; the customer is in credit for it.
    const ret = ok<{ id: string }>(
      await api.post('/api/v1/returns/customer').send({
        shopId: ctx.shopId,
        returnDate: today,
        customerId: sale.customerId,
        invoiceId: sale.id,
        reason: 'Unwanted',
        items: [{ productId: ctx.productId, quantity: 1, unitPrice: 19.99 }],
      }),
    );
    ok(await api.post(`/api/v1/returns/customer/${ret.id}/post`));
    const note = await asSystem(() => prisma.creditNote.findFirstOrThrow({ where: { returnId: ret.id } }));
    expect(await bal('sales_returns')).not.toBe('0.00');
    expect(Number(await bal('debtors'))).toBeCloseTo(Number(debtorsBeforePos) - Number(note.amount), 2);

    // The customer's ledger lines equal their open invoices less unapplied credit.
    const invoices = await asSystem(() => prisma.invoiceHeader.findMany({ where: { customerId: ctx.customerId, status: { notIn: ['VOID', 'DRAFT'] } } }));
    const open = invoices.reduce((s, i) => s + Number(i.totalValue) - Number(i.paidValue) - Number(i.creditedValue), 0);
    const notes = await asSystem(() => prisma.creditNote.findMany({ where: { customerId: ctx.customerId, status: { not: 'VOID' } } }));
    const unapplied = notes.reduce((s, n) => s + Number(n.amount) - Number(n.appliedAmt), 0);
    const party = await asSystem(() =>
      prisma.glEntry.aggregate({ where: { companyId: ctx.companyId, accountId: accounts.debtors, partyType: 'CUSTOMER', partyId: ctx.customerId }, _sum: { debit: true, credit: true } }),
    );
    const partyNet = Number(party._sum.debit ?? 0) - Number(party._sum.credit ?? 0);
    expect(partyNet.toFixed(2)).toBe((open - unapplied).toFixed(2));

    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);
  });
});
