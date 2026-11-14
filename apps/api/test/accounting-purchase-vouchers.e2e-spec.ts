import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * The purchase side (accounting roadmap Phase 2.3): with active books a
 * supplier bill clears Stock Received But Not Billed into Creditors, payments
 * move money out of Bank or Cash, a reversal or void undoes its voucher, and a
 * supplier return puts the supplier in debit at their price with the stock
 * leaving at cost. The supplier's ledger lines add up to their open bills.
 */
describe('Purchase vouchers (e2e)', () => {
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

  async function receive(ctx: WorkflowContext, quantity: number, rate: number) {
    const api = authed(app, ctx.token);
    const supplier = await asSystem(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: supplier.supplierName,
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: rate })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    return gr.id;
  }

  it('posts nothing for a company whose books are not active', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const gr = await receive(ctx, 5, 20);
    const bill = ok<{ id: string }>(await api.post(`/api/v1/supplier-bills/from-gr/${gr}`).send({ supplierId: ctx.supplierId }));
    ok(await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 10, paymentDate: todayDateString(), method: 'BANK' }));
    expect(await asSystem(() => prisma.glVoucher.count({ where: { companyId: ctx.companyId } }))).toBe(0);
  });

  it('posts bills, payments, reversals, voids and supplier returns, and the supplier ledger matches the open bills', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const bal = (key: string) => accountBalance(app, ctx.companyId, accounts[key]);
    const bank = await asSystem(() => prisma.glAccount.findFirstOrThrow({ where: { companyId: ctx.companyId, code: '1121' } }));

    // Receive 10 × 30 and bill it: the bill clears received-not-billed into Creditors.
    const gr1 = await receive(ctx, 10, 30);
    expect(await bal('stock_received_not_billed')).toBe('-300.00');
    const bill1 = ok<{ id: string }>(await api.post(`/api/v1/supplier-bills/from-gr/${gr1}`).send({ supplierId: ctx.supplierId, billDate: today }));
    expect(await bal('stock_received_not_billed')).toBe('0.00');
    expect(await bal('creditors')).toBe('-300.00');
    const billLines = await asSystem(() => prisma.glEntry.findMany({ where: { companyId: ctx.companyId, voucher: { sourceType: 'SUPPLIER_BILL', sourceId: bill1.id } } }));
    expect(billLines.find((l) => l.accountId === accounts.creditors)).toMatchObject({ partyType: 'SUPPLIER', partyId: ctx.supplierId, shopId: ctx.shopId });

    // Pay 100 by bank and 50 in cash; reverse the cash payment.
    ok(await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill1.id, amount: 100, paymentDate: today, method: 'BANK' }));
    const cash = ok<{ id: string }>(await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill1.id, amount: 50, paymentDate: today, method: 'cash' }));
    expect(await accountBalance(app, ctx.companyId, bank.id)).toBe('-100.00');
    expect(await bal('cash')).toBe('-50.00');
    ok(await api.post(`/api/v1/supplier-payments/${cash.id}/reverse`).send({ reason: 'Recorded twice' }));
    expect(await bal('cash')).toBe('0.00');
    const reversal = await asSystem(() => prisma.glVoucher.findFirst({ where: { companyId: ctx.companyId, sourceType: 'SUPPLIER_PAYMENT', sourceId: cash.id, reversesVoucherId: { not: null } } }));
    expect(reversal).not.toBeNull();

    // Return 2 to the supplier (acknowledged): the supplier owes 60 back, the stock leaves at its cost (60).
    const grItem = await asSystem(() => prisma.goodsReceiptItem.findFirstOrThrow({ where: { grHeaderId: gr1 } }));
    const sr = ok<{ id: string }>(
      await api.post('/api/v1/returns/supplier').send({ shopId: ctx.shopId, returnDate: today, goodsReceiptId: gr1, items: [{ goodsReceiptItemId: grItem.id, returnQty: 2, reasonCode: 'DAMAGED' }] }),
    );
    ok(await api.post(`/api/v1/returns/supplier/${sr.id}/submit`));
    ok(await api.post(`/api/v1/returns/supplier/${sr.id}/acknowledge`));
    const returnLines = await asSystem(() => prisma.glEntry.findMany({ where: { companyId: ctx.companyId, voucher: { sourceType: 'SUPPLIER_RETURN', sourceId: sr.id } } }));
    expect(returnLines.find((l) => l.accountId === accounts.stock_in_hand)?.credit.toFixed(2)).toBe('60.00');
    expect(returnLines.reduce((sum, l) => sum + Number(l.debit), 0).toFixed(2)).toBe('60.00');

    // Receive and bill 5 × 40, then void the bill: received-not-billed is open again.
    const gr2 = await receive(ctx, 5, 40);
    const bill2 = ok<{ id: string }>(await api.post(`/api/v1/supplier-bills/from-gr/${gr2}`).send({ supplierId: ctx.supplierId, billDate: today }));
    expect(await bal('stock_received_not_billed')).toBe('0.00');
    ok(await api.post(`/api/v1/supplier-bills/${bill2.id}/void`).send({ reason: 'Wrong supplier' }));
    expect(await bal('stock_received_not_billed')).toBe('-200.00');

    // The supplier's ledger lines add up to what the open bills say is owed.
    const bills = await asSystem(() => prisma.supplierBillHeader.findMany({ where: { supplierId: ctx.supplierId, status: { not: 'VOID' } } }));
    const owed = bills.reduce((sum, b) => sum + Number(b.totalValue) - Number(b.paidValue) - Number(b.debitedValue), 0);
    const party = await asSystem(() =>
      prisma.glEntry.aggregate({ where: { companyId: ctx.companyId, accountId: accounts.creditors, partyType: 'SUPPLIER', partyId: ctx.supplierId }, _sum: { debit: true, credit: true } }),
    );
    const partyNet = Number(party._sum.credit ?? 0) - Number(party._sum.debit ?? 0);
    expect({ owed: owed.toFixed(2), ledger: partyNet.toFixed(2) }).toEqual({ owed: '140.00', ledger: '140.00' });

    // Stock agrees with the stock ledger, and the books balance.
    const summary = await asSystem(() => prisma.stockSummary.aggregate({ where: { shopId: ctx.shopId }, _sum: { stockValue: true } }));
    expect(await bal('stock_in_hand')).toBe(Number(summary._sum.stockValue ?? 0).toFixed(2));
    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);
  });
});
