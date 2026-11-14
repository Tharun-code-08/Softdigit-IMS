import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Line = { lineNo: number; description: string; taxableValue: string; cgstAmount: string; sgstAmount: string; igstAmount: string; lineValue: string };
type Invoice = { id: string; totalValue: string; taxAmount: string; totalCgst: string; totalSgst: string; totalIgst: string; items: Line[] };

/**
 * Invoice lines (accounting roadmap slice 2.4b): an invoice made from lines or
 * from a sales order has its GST and total worked out by the server, and a
 * different total from the client is refused; an invoice with just a total
 * still works for existing clients. The ledger posts the invoice's own GST.
 */
describe('Invoice lines (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(180_000);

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

  it('computes lines and totals on the server, refuses a different total, and posts the GST', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const base = { shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today };

    // Lines: the fixture product (selling price 19.99) at an explicit 18%, and a service line with no product.
    const items = [
      { productId: ctx.productId, quantity: 2, gstRate: 18 },
      { description: 'Delivery', quantity: 1, unitPrice: 100, gstRate: 18 },
    ];
    const invoice = ok<Invoice>(await api.post('/api/v1/invoices').send({ ...base, items }));
    expect(invoice.items.map((l) => [l.lineNo, l.description, l.taxableValue, l.lineValue])).toEqual([
      [1, expect.any(String), '39.98', '47.18'],
      [2, 'Delivery', '100', '118'],
    ]);
    expect([invoice.totalValue, invoice.taxAmount, invoice.totalCgst, invoice.totalSgst]).toEqual(['165.18', '25.2', '12.6', '12.6']);
    // A total that disagrees with the lines is refused; the same total is accepted.
    const wrong = await api.post('/api/v1/invoices').send({ ...base, items, totalValue: 160 });
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(wrong.body)).toContain('165.18');
    ok(await api.post('/api/v1/invoices').send({ ...base, items, totalValue: 165.18 }));

    // The ledger takes the invoice's own GST: output tax 2 × 25.20, sales 2 × 139.98.
    expect(await accountBalance(app, ctx.companyId, accounts.output_cgst)).toBe('-25.20');
    expect(await accountBalance(app, ctx.companyId, accounts.output_sgst)).toBe('-25.20');
    expect(await accountBalance(app, ctx.companyId, accounts.sales)).toBe('-279.96');

    // A sales order invoiced: its lines come across and its total is the invoice's; another total is refused.
    const so = ok<{ id: string; totalValue: string; totalCgst: string }>(
      await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: today, customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 3, uom: 'PCS', unitPrice: 50, taxRate: 0.12 }] }),
    );
    ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`));
    expect((await api.post('/api/v1/invoices').send({ ...base, salesOrderId: so.id, totalValue: Number(so.totalValue) + 1 })).status).toBe(400);
    expect((await api.post('/api/v1/invoices').send({ ...base, salesOrderId: so.id, items })).status).toBe(400);
    const fromOrder = ok<Invoice>(await api.post('/api/v1/invoices').send({ ...base, salesOrderId: so.id }));
    expect(Number(fromOrder.totalValue)).toBe(Number(so.totalValue));
    expect(Number(fromOrder.totalCgst)).toBe(Number(so.totalCgst));
    expect(fromOrder.items).toHaveLength(1);
    expect(Number(fromOrder.items[0].taxableValue)).toBe(150);

    // An invoice with just a total still works (no lines, no GST); with nothing at all it is refused.
    const legacy = ok<Invoice>(await api.post('/api/v1/invoices').send({ ...base, totalValue: 75 }));
    expect([legacy.totalValue, legacy.items.length]).toEqual(['75', 0]);
    expect((await api.post('/api/v1/invoices').send(base)).status).toBe(400);

    // The detail view returns the lines.
    expect(ok<Invoice>(await api.get(`/api/v1/invoices/${invoice.id}`)).items).toHaveLength(2);
    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);
  });
});
