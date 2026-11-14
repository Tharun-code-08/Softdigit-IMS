import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Bill = { id: string; billNumber: string; totalValue: string; taxableValue: string; totalCgst: string; totalSgst: string; totalIgst: string; varianceAmount: string; status: string };
type HealthRun = { checks: { key: string; ok: boolean }[] };

/**
 * Supplier bills as suppliers send them (accounting roadmap slice 3.3a): bills
 * without a goods receipt charged to expense and asset accounts with input GST;
 * each supplier invoice number recorded once per supplier (free again once the
 * bill is voided); bills from a goods receipt at the supplier's own prices,
 * within the over-billing allowance, with the difference to Purchase Price Variance.
 */
describe('Standalone supplier bills and over-billing (e2e)', () => {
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

  it('bills expenses and assets with GST, keeps supplier invoice numbers unique, and bills receipts at the supplier prices', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const balance = (key: string) => accountBalance(app, ctx.companyId, accounts[key]);

    // Rent (18%) and chairs (12%), within the state: CGST + SGST.
    const bill = ok<Bill>(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: ctx.supplierId,
        shopId: ctx.shopId,
        billDate: today,
        supplierInvoiceNumber: 'INV/2026-0417',
        supplierInvoiceDate: today,
        items: [
          { description: 'Shop rent, November', accountId: accounts.office_rent, quantity: 1, unitCost: 10000, gstRate: 18 },
          { description: 'Chairs', accountId: accounts.furniture_fixtures, quantity: 4, unitCost: 1250, gstRate: 12 },
        ],
      }),
    );
    expect(bill).toMatchObject({ taxableValue: '15000', totalCgst: '1200', totalSgst: '1200', totalIgst: '0', totalValue: '17400', status: 'ISSUED' });
    expect(await balance('office_rent')).toBe('10000.00');
    expect(await balance('furniture_fixtures')).toBe('5000.00');
    expect(await balance('input_cgst')).toBe('1200.00');
    expect(await balance('input_sgst')).toBe('1200.00');
    expect(await balance('creditors')).toBe('-17400.00');

    // The same supplier invoice (however it is typed) is refused, naming the bill that has it.
    const again = await api.post('/api/v1/supplier-bills').send({
      supplierId: ctx.supplierId,
      shopId: ctx.shopId,
      supplierInvoiceNumber: 'inv 2026 0417',
      items: [{ description: 'Rent again', accountId: accounts.office_rent, quantity: 1, unitCost: 100 }],
    });
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.body)).toContain(bill.billNumber);
    // Lines need an expense or asset account once the books are active.
    const noAccount = await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, items: [{ description: 'Misc', quantity: 1, unitCost: 10 }] });
    expect(noAccount.status).toBe(400);
    const stockAccount = await api.post('/api/v1/supplier-bills').send({
      supplierId: ctx.supplierId,
      shopId: ctx.shopId,
      items: [{ description: 'Goods', accountId: accounts.stock_in_hand, quantity: 1, unitCost: 10 }],
    });
    expect(stockAccount.status).toBe(400);

    // Its PDF shows the description-only lines.
    const pdf = await api.get(`/api/v1/documents/supplier-bill/${bill.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);

    // Voiding it reverses the voucher and frees the supplier invoice number.
    ok(await api.post(`/api/v1/supplier-bills/${bill.id}/void`).send({ reason: 'Entered on the wrong shop' }));
    expect(await balance('creditors')).toBe('0.00');
    expect(await balance('input_cgst')).toBe('0.00');
    ok(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: ctx.supplierId,
        shopId: ctx.shopId,
        supplierInvoiceNumber: 'INV/2026-0417',
        items: [{ description: 'Shop rent, November', accountId: accounts.office_rent, quantity: 1, unitCost: 10000, gstRate: 18 }],
      }),
    );

    // A goods receipt of 10 at 30 billed at the supplier's 31.50: refused with no allowance, allowed at 5%.
    const supplier = await TenantContext.runWithSystemAccess(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));
    const gr = ok<{ id: string; items: { id: string }[] }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: today,
        shopId: ctx.shopId,
        supplierName: supplier.supplierName,
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 30 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const grItemId = gr.items[0].id;
    const priced = { supplierId: ctx.supplierId, billDate: today, supplierInvoiceNumber: 'INV/2026-0430', lineCosts: [{ grItemId, unitCost: 31.5 }] };
    const refused = await api.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).send(priced);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toMatch(/more than the receipt's 300.00/);
    await api.patch('/api/v1/accounting/settings').send({ overBillingPercent: 5 }).expect(200);
    const grBill = ok<Bill>(await api.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).send(priced));
    expect(grBill).toMatchObject({ totalValue: '315', varianceAmount: '15' });
    expect(await balance('stock_received_not_billed')).toBe('0.00');
    expect(await balance('purchase_variance')).toBe('15.00');

    // The supplier balances still agree with their open bills.
    const health = ok<HealthRun>(await api.post('/api/v1/accounting/health/run'));
    expect(health.checks.find((c) => c.key === 'payables_match')?.ok).toBe(true);
  });
});
