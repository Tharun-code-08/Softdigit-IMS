import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Row = { key: string; label: string; detail: string | null; revenue: string; cost: string; grossProfit: string; margin: string | null; estimatedRevenue: string; lines: number };
type Report = {
  groupBy: string;
  rows: Row[];
  total: Omit<Row, 'key' | 'label' | 'detail'>;
  revenueByBasis: { SHIPPED: string; AVERAGE: string; NONE: string };
  creditNotes: { count: number; amount: string };
};

/**
 * Gross profit (accounting roadmap slice 8.1b): sales lines against what the goods cost. A line from a shipped sales
 * order or a POS sale is costed at what left stock for it; a product line with no shipment at the current average cost
 * (an estimate); a line without a product at nothing.
 */
describe('Gross profit (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(300_000);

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

  async function stockUp(ctx: WorkflowContext, quantity: number, rate: number) {
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'GP Supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: rate })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
  }

  async function posSale(ctx: WorkflowContext, quantity: number) {
    const api = authed(app, ctx.token);
    const lines = [{ productId: ctx.productId, quantity }];
    const probe = await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: 0.01 }] });
    const total = Number(JSON.stringify(probe.body).match(/invoice total \(([\d.]+)\)/)?.[1]);
    return ok<{ invoice: { id: string; invoiceNumber: string } }>(await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: total }] })).invoice;
  }

  it('costs shipped lines at what left stock, other product lines at the average cost, and services at nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);
    await stockUp(ctx, 10, 30);

    // A sales order of 3 at 50, shipped (cost 3 × 30) and invoiced: its lines are the order's.
    const so = ok<{ id: string; items: { id: string }[] }>(
      await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: today, customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 3, uom: 'PCS', unitPrice: 50, taxRate: 0 }] }),
    );
    ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`));
    ok(await api.post(`/api/v1/sales-orders/${so.id}/items/${so.items[0].id}/fulfill`).send({ quantity: 3 }));
    const fromOrder = ok<{ id: string; invoiceNumber: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, salesOrderId: so.id, invoiceDate: today }));

    // A POS sale of 2 (cost 2 × 30); its invoice keeps no lines of its own.
    const pos = await posSale(ctx, 2);

    // Stock bought dearer: 10 at 36, so the average is now (5 × 30 + 10 × 36) ÷ 15 = 34.
    await stockUp(ctx, 10, 36);

    // An invoice of its own lines: 2 of the product at 45 (no shipment: costed at the average, 34) and installation.
    const own = ok<{ id: string; invoiceNumber: string }>(
      await api.post('/api/v1/invoices').send({
        shopId: ctx.shopId,
        customerId: ctx.customerId,
        invoiceDate: today,
        items: [
          { productId: ctx.productId, quantity: 2, unitPrice: 45, gstRate: 0 },
          { description: 'Installation', quantity: 1, unitPrice: 100, gstRate: 0 },
        ],
      }),
    );
    // A voided invoice counts for nothing.
    const voided = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ description: 'Mistake', quantity: 1, unitPrice: 999, gstRate: 0 }] }));
    ok(await api.post(`/api/v1/invoices/${voided.id}/void`).send({ reason: 'Raised in error' }));

    // By invoice.
    const byInvoice = ok<Report>(await api.get('/api/v1/accounting/reports/gross-profit'));
    const row = (id: string) => byInvoice.rows.find((r) => r.key === id)!;
    expect(byInvoice.rows.map((r) => r.key).sort()).toEqual([fromOrder.id, pos.id, own.id].sort());
    expect(row(fromOrder.id)).toMatchObject({ label: fromOrder.invoiceNumber, detail: today, revenue: '150.00', cost: '90.00', grossProfit: '60.00', margin: '40.00', estimatedRevenue: '0.00', lines: 1 });
    const posRow = row(pos.id);
    expect(posRow.cost).toBe('60.00');
    expect(posRow.estimatedRevenue).toBe('0.00');
    expect(Number(posRow.grossProfit)).toBeCloseTo(Number(posRow.revenue) - 60, 2);
    expect(row(own.id)).toMatchObject({ revenue: '190.00', cost: '68.00', grossProfit: '122.00', estimatedRevenue: '90.00', lines: 2 });
    const posRevenue = Number(posRow.revenue);
    expect(byInvoice.total).toMatchObject({ cost: '218.00', estimatedRevenue: '90.00', lines: 4 });
    expect(Number(byInvoice.total.revenue)).toBeCloseTo(340 + posRevenue, 2);
    expect(byInvoice.revenueByBasis).toEqual({ SHIPPED: (150 + posRevenue).toFixed(2), AVERAGE: '90.00', NONE: '100.00' });
    expect(byInvoice.creditNotes).toEqual({ count: 0, amount: '0.00' });

    // By product: the product sold 7 in all; installation on its own row.
    const byProduct = ok<Report>(await api.get('/api/v1/accounting/reports/gross-profit?groupBy=PRODUCT'));
    const product = byProduct.rows.find((r) => r.key === ctx.productId)!;
    expect([product.detail, product.cost, product.estimatedRevenue]).toEqual(['7', '218.00', '90.00']);
    expect(byProduct.rows.find((r) => r.label === 'Installation')).toMatchObject({ revenue: '100.00', cost: '0.00', grossProfit: '100.00', margin: '100.00' });

    // By customer and by shop: one each, the same totals; one shop's report is the same.
    const byCustomer = ok<Report>(await api.get('/api/v1/accounting/reports/gross-profit?groupBy=CUSTOMER'));
    expect(byCustomer.rows).toHaveLength(1);
    expect(byCustomer.rows[0].cost).toBe('218.00');
    expect(ok<Report>(await api.get(`/api/v1/accounting/reports/gross-profit?groupBy=SHOP&shopId=${ctx.shopId}`)).total).toEqual(byInvoice.total);

    // CSV.
    const csv = await api.get('/api/v1/accounting/reports/gross-profit/csv?groupBy=PRODUCT');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('"Installation","1","100","0","100","100","0"');

    // Another company's shop is refused.
    const other = await seedWorkflowMasterData(app);
    expect((await api.get(`/api/v1/accounting/reports/gross-profit?shopId=${other.shopId}`)).status).toBe(400);
  });
});
