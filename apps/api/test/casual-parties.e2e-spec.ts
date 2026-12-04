import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Invoice = { id: string; customerId: string; walkInName: string | null; walkInPhone: string | null };
type Po = { id: string; supplier: string; supplierId: string | null; oneTimeSupplierName: string | null; oneTimeSupplierPhone: string | null; oneTimeSupplierEmail: string | null };

/**
 * Casual parties: a walk-in buyer is billed to the plant's walk-in customer with their own name and mobile number on
 * the invoice; a one-time seller's purchase order is booked to the company's single "One Time Supplier" record with
 * the seller's details on the order, and receipts made from it show them.
 */
describe('Walk-in buyers and one-time suppliers (e2e)', () => {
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

  async function stockUp(ctx: WorkflowContext, quantity: number) {
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'Stock supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: 5 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
  }

  it("invoices a walk-in buyer under the plant's walk-in customer, with their name and optional mobile number", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const base = { shopId: ctx.shopId, invoiceDate: todayDateString(), items: [{ description: 'Repair', quantity: 1, unitPrice: 100, gstRate: 0 }] };

    const first = ok<Invoice>(await api.post('/api/v1/invoices').send({ ...base, walkIn: true, walkInName: ' Ravi  Kumar ', walkInPhone: '+91 98765-43210' }));
    expect(first).toMatchObject({ walkInName: 'Ravi Kumar', walkInPhone: '+919876543210' });
    const second = ok<Invoice>(await api.post('/api/v1/invoices').send({ ...base, walkIn: true, walkInName: 'Meena' }));
    expect(second).toMatchObject({ walkInName: 'Meena', walkInPhone: null });
    // Both are booked to the one walk-in customer of the plant, not to new customers.
    expect(second.customerId).toBe(first.customerId);
    expect(first.customerId).not.toBe(ctx.customerId);

    const read = ok<Invoice>(await api.get(`/api/v1/invoices/${first.id}`));
    expect(read).toMatchObject({ walkInName: 'Ravi Kumar', walkInPhone: '+919876543210' });
    const found = ok<Invoice[]>(await api.get('/api/v1/invoices').query({ shop_id: ctx.shopId, search: 'ravi kum' }));
    expect(found.map((i) => i.id)).toEqual([first.id]);

    // The name is required; names belong only to the walk-in customer.
    expect((await api.post('/api/v1/invoices').send({ ...base, walkIn: true, walkInPhone: '9876543210' })).status).toBe(400);
    expect((await api.post('/api/v1/invoices').send({ ...base, walkIn: true, walkInName: 'Ravi', walkInPhone: 'call me' })).status).toBe(400);
    expect((await api.post('/api/v1/invoices').send({ ...base, customerId: ctx.customerId, walkInName: 'Ravi' })).status).toBe(400);
    expect((await api.post('/api/v1/invoices').send({ ...base, customerId: ctx.customerId, walkIn: true, walkInName: 'Ravi' })).status).toBe(400);
    // An invoice without a customer and without walkIn is still refused.
    expect((await api.post('/api/v1/invoices').send(base)).status).toBe(400);
  });

  it('keeps the walk-in name on a POS sale, even on a till whose default customer is a named one', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await stockUp(ctx, 10);
    const till = ok<{ id: string }>(await api.post('/api/v1/pos/profiles').send({ name: 'Counter W', shopId: ctx.shopId, paymentMethods: ['CASH'], defaultCustomerId: ctx.customerId }));
    const sale = (body: object) => api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, posProfileId: till.id, lines: [{ productId: ctx.productId, quantity: 1 }], payments: [{ method: 'CASH', amount: 19.99 }], ...body });

    const walkIn = ok<{ invoice: Invoice }>(await sale({ walkIn: true, walkInName: 'Ravi', walkInPhone: '9876543210' }));
    expect(walkIn.invoice).toMatchObject({ walkInName: 'Ravi', walkInPhone: '9876543210' });
    expect(walkIn.invoice.customerId).not.toBe(ctx.customerId);
    // Without walkIn, the till's default customer, as before, and no buyer details.
    const regular = ok<{ invoice: Invoice }>(await sale({}));
    expect(regular.invoice).toMatchObject({ customerId: ctx.customerId, walkInName: null });
    expect((await sale({ walkIn: true })).status).toBe(400);
    expect((await sale({ walkInName: 'Ravi' })).status).toBe(400);
  });

  it('books one-time sellers to the single One Time Supplier record and carries their details to receipts', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const poDate = todayDateString();
    const base = { poDate, shopId: ctx.shopId, supplier: 'One Time Supplier', items: [{ productId: ctx.productId, orderQty: 3, rate: 5 }] };

    const ravi = ok<Po>(await api.post('/api/v1/purchase-orders').send({ ...base, oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierPhone: '98765 43210', oneTimeSupplierEmail: 'Ravi@Example.com' }));
    expect(ravi).toMatchObject({ supplier: 'One Time Supplier', oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierPhone: '9876543210', oneTimeSupplierEmail: 'ravi@example.com' });
    const meena = ok<Po>(await api.post('/api/v1/purchase-orders').send({ ...base, oneTimeSupplierName: 'Meena Agencies', oneTimeSupplierPhone: '9123456780' }));
    expect(meena.supplierId).toBe(ravi.supplierId);
    expect(meena.oneTimeSupplierEmail).toBeNull();

    // Name and mobile number are required.
    expect((await api.post('/api/v1/purchase-orders').send({ ...base, oneTimeSupplierName: 'No Phone' })).status).toBe(400);
    expect((await api.post('/api/v1/purchase-orders').send(base)).status).toBe(400);

    // One record for all of them in the supplier master; it keeps its name and cannot be deleted.
    const suppliers = ok<Array<{ id: string; supplierCode: string }>>(await api.get('/api/v1/suppliers').query({ search: 'One Time Supplier' }));
    expect(suppliers.filter((s) => s.supplierCode === 'ONE-TIME').map((s) => s.id)).toEqual([ravi.supplierId]);
    expect((await api.patch(`/api/v1/suppliers/${ravi.supplierId}`).send({ supplierName: 'Casual' })).status).toBe(400);
    const parties = ok<{ data: Array<{ name: string; phone: string; orderCount: number }>; truncated: boolean }>(await api.get(`/api/v1/suppliers/${ravi.supplierId}/one-time-parties`));
    expect(parties.truncated).toBe(false);
    expect(parties.data.map((p) => `${p.name} ${p.phone} ${p.orderCount}`).sort()).toEqual(['Meena Agencies 9123456780 1', 'Ravi Traders 9876543210 1']);

    // Found by the seller's own name.
    const found = ok<Po[]>(await api.get('/api/v1/purchase-orders').query({ shop_id: ctx.shopId, search: 'ravi trad' }));
    expect(found.map((p) => p.id)).toEqual([ravi.id]);

    // A receipt against the order shows the seller's details from the order.
    ok(await api.post(`/api/v1/purchase-orders/${ravi.id}/confirm`));
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: poDate,
        shopId: ctx.shopId,
        purchaseOrderId: ravi.id,
        supplierName: 'One Time Supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 3, purchaseRate: 5 })],
      }),
    );
    const receipt = ok<{ purchaseOrder: { oneTimeSupplierName: string; oneTimeSupplierPhone: string } }>(await api.get(`/api/v1/goods-receipts/${gr.id}`));
    expect(receipt.purchaseOrder).toMatchObject({ oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierPhone: '9876543210' });

    // Once received against, the seller on the order cannot change.
    expect((await api.patch(`/api/v1/purchase-orders/${ravi.id}`).send({ oneTimeSupplierName: 'Someone Else', oneTimeSupplierPhone: '9000000000' })).status).toBe(400);
  });
});
