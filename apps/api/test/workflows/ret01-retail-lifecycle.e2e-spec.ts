import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from '../helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from '../helpers/e2e-http';
import { seedWorkflowMasterData } from '../helpers/workflow-fixture';

/**
 * RET-01 (#205): one multi-store retail lifecycle through the public API, as a
 * launch gate on top of the module suites. Purchase with partial receipts, a
 * transfer between stores, a sales order shipped in part with the rest on
 * backorder, concurrent POS sales that must not oversell, a GST invoice and
 * payments, a customer return, a cancellation, and the ledger and reports that
 * must account for every unit.
 */
describe('RET-01 retail lifecycle across two stores (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  /** Asserts the status, and shows the API's error body when it is wrong. */
  const ok = <T>(res: Response, status: number): T => {
    if (res.status !== status) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('purchases, transfers, sells (partial, backorder, concurrent POS), invoices, returns and reconciles', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const tag = uniqueCode('R1');

    // ── Second store, and a product stocked in both ─────────────────────────
    const storeB = ok<{ id: string }>(
      await api.post('/api/v1/shops').send({
        shopNumber: `B-${tag}`.slice(0, 20),
        shopName: `Store B ${tag}`,
        address: '3 Market Street',
        contactPerson: 'Store B lead',
        mobile: '+919000000001',
        email: `store-b-${tag.toLowerCase()}@e2e.local`,
      }),
      201,
    );
    const product = ok<{ id: string }>(
      await api.post('/api/v1/products').send({
        productCode: `RET-${tag}`.slice(0, 40),
        description: `Retail item ${tag}`,
        uom: 'PCS',
        category: 'e2e',
        hsnCode: '6109',
        gstRate: 12,
        purchasePrice: 50,
        sellingPrice: 100,
        plants: [
          { shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 },
          { shopId: storeB.id, openingStock: 0, minStockLevel: 0 },
        ],
      }),
      201,
    );
    const stock = async (shopId: string) =>
      Number(
        (await asSystem(() => prisma.stockSummary.findUnique({ where: { shopId_productId: { shopId, productId: product.id } } })))
          ?.currentStock ?? 0,
      );

    // ── Purchase: PO for 100, received in two parts ──────────────────────────
    const po = ok<{ id: string }>(
      await api.post('/api/v1/purchase-orders').send({
        poDate: today,
        shopId: ctx.shopId,
        supplier: 'RET-01 Supplier',
        items: [{ productId: product.id, orderQty: 100, rate: 50 }],
      }),
      201,
    );
    ok(await api.post(`/api/v1/purchase-orders/${po.id}/confirm`), 201);
    for (const quantity of [60, 40]) {
      const gr = ok<{ id: string }>(
        await api.post('/api/v1/goods-receipts').send({
          grDate: today,
          shopId: ctx.shopId,
          purchaseOrderId: po.id,
          supplierName: 'RET-01 Supplier',
          items: [grLineItem({ productId: product.id, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: 50 })],
        }),
        201,
      );
      ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`), 201);
    }
    expect(ok<{ lifecycleStatus: string }>(await api.get(`/api/v1/purchase-orders/${po.id}`), 200).lifecycleStatus).toBe('FULLY_RECEIVED');
    expect(await stock(ctx.shopId)).toBe(100);

    // ── Transfer 30 from store A to store B ─────────────────────────────────
    const transfer = ok<{ id: string }>(
      await api.post('/api/v1/stock-transfers').send({
        fromShopId: ctx.shopId,
        toShopId: storeB.id,
        transferDate: today,
        items: [{ productId: product.id, quantity: 30, uom: 'PCS' }],
      }),
      201,
    );
    ok(await api.post(`/api/v1/stock-transfers/${transfer.id}/post`), 201);
    expect(await stock(ctx.shopId)).toBe(70);
    expect(await stock(storeB.id)).toBe(30);

    // ── Sales order for 90 at store A: ship 70 now, 20 stay on backorder ────
    const so = ok<{ id: string; items: { id: string }[] }>(
      await api.post('/api/v1/sales-orders').send({
        shopId: ctx.shopId,
        orderDate: today,
        customerId: ctx.customerId,
        items: [{ productId: product.id, quantity: 90, unitPrice: 100 }],
      }),
      201,
    );
    ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`), 201);
    const line = so.items[0].id;
    await api.post(`/api/v1/sales-orders/${so.id}/items/${line}/fulfill`).send({ quantity: 91 }).expect(400);
    const shipped = ok<{ fulfillmentStatus: string; status: string }>(
      await api.post(`/api/v1/sales-orders/${so.id}/items/${line}/fulfill`).send({ quantity: 70 }),
      201,
    );
    expect(shipped.fulfillmentStatus).toBe('PARTIAL');
    expect(await stock(ctx.shopId)).toBe(0);
    // The backorder can't ship until stock arrives: no negative stock.
    const backorder = await api.post(`/api/v1/sales-orders/${so.id}/items/${line}/fulfill`).send({ quantity: 20 });
    expect([400, 409, 422]).toContain(backorder.status);
    expect(await stock(ctx.shopId)).toBe(0);

    // ── Concurrent POS sales at store B: 5 tills sell 10 each from 30 ───────
    const sale = (i: number) =>
      api.post('/api/v1/pos/sales').send({
        shopId: storeB.id,
        lines: [{ productId: product.id, quantity: 10 }],
        // Deliberately short, so the sale is refused with the total it needs.
        payments: [{ method: 'CASH', amount: 0.01 }],
        idempotencyKey: `${tag}-till-${i}`,
      });
    // Price the sale once to learn the GST-inclusive total the payment must match.
    const probe = await sale(-1);
    const total = Number(JSON.stringify(probe.body).match(/invoice total \(([\d.]+)\)/)?.[1]);
    expect(total).toBeGreaterThan(0);
    const tills = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        api.post('/api/v1/pos/sales').send({
          shopId: storeB.id,
          lines: [{ productId: product.id, quantity: 10 }],
          payments: [{ method: i % 2 ? 'UPI' : 'CASH', amount: total }],
          idempotencyKey: `${tag}-till-${i}`,
        }),
      ),
    );
    const sold = tills.filter((r) => r.status === 201);
    expect(sold).toHaveLength(3);
    expect(tills.filter((r) => r.status !== 201).every((r) => [400, 409].includes(r.status))).toBe(true);
    expect(await stock(storeB.id)).toBe(0);

    // A retried till request (same idempotency key) does not sell twice.
    const firstSold = tills.findIndex((r) => r.status === 201);
    const replay = await api.post('/api/v1/pos/sales').send({
      shopId: storeB.id,
      lines: [{ productId: product.id, quantity: 10 }],
      payments: [{ method: 'CASH', amount: total }],
      idempotencyKey: `${tag}-till-${firstSold}`,
    });
    expect([200, 201]).toContain(replay.status);
    expect(await stock(storeB.id)).toBe(0);

    // ── GST invoice and payments for a POS sale ─────────────────────────────
    const posSale = unwrap<{ invoice: { id: string; totalValue: string; taxAmount: string; paidValue: string; status: string } }>(sold[0].body);
    expect(posSale.invoice.status).toBe('PAID');
    expect(Number(posSale.invoice.taxAmount)).toBeGreaterThan(0);
    // An intra-state sale (no customer GSTIN) splits 12% GST evenly into CGST and SGST.
    const posLines = await asSystem(() =>
      prisma.salesOrderItem.findMany({ where: { header: { invoices: { some: { id: posSale.invoice.id } } } } }),
    );
    expect(posLines).toHaveLength(1);
    expect(Number(posLines[0].cgstRate) + Number(posLines[0].sgstRate) + Number(posLines[0].igstRate)).toBe(12);
    expect(Number(posLines[0].cgstRate)).toBe(Number(posLines[0].sgstRate));
    expect(Number(posSale.invoice.paidValue)).toBeCloseTo(Number(posSale.invoice.totalValue), 2);
    const receipts = await asSystem(() => prisma.paymentReceipt.findMany({ where: { invoiceId: posSale.invoice.id } }));
    expect(receipts.reduce((sum, r) => sum + Number(r.amount), 0)).toBeCloseTo(Number(posSale.invoice.totalValue), 2);

    // ── Customer return of 4 units at store B puts them back ────────────────
    const invoice = await asSystem(() => prisma.invoiceHeader.findUniqueOrThrow({ where: { id: posSale.invoice.id } }));
    const ret = ok<{ id: string }>(
      await api.post('/api/v1/returns/customer').send({
        shopId: storeB.id,
        returnDate: today,
        customerId: invoice.customerId,
        invoiceId: invoice.id,
        reason: 'Size exchange',
        items: [{ productId: product.id, quantity: 4, unitPrice: 100 }],
      }),
      201,
    );
    ok(await api.post(`/api/v1/returns/customer/${ret.id}/post`), 201);
    expect(await stock(storeB.id)).toBe(4);
    // Its credit note reverses the GST charged (RET-04): 4 x 100 + 12% split CGST/SGST.
    const creditNote = await asSystem(() => prisma.creditNote.findUniqueOrThrow({ where: { returnId: ret.id } }));
    expect([creditNote.taxableValue, creditNote.cgstAmount, creditNote.sgstAmount, creditNote.igstAmount, creditNote.amount].map(Number)).toEqual([
      400, 24, 24, 0, 448,
    ]);

    // ── Cancellation: a confirmed PO that was never received ────────────────
    const spare = ok<{ id: string }>(
      await api.post('/api/v1/purchase-orders').send({
        poDate: today,
        shopId: ctx.shopId,
        supplier: 'RET-01 Supplier',
        items: [{ productId: product.id, orderQty: 5, rate: 50 }],
      }),
      201,
    );
    ok(await api.post(`/api/v1/purchase-orders/${spare.id}/confirm`), 201);
    const cancelled = await api.post(`/api/v1/purchase-orders/${spare.id}/cancel`).send({ reason: 'Supplier out of stock' });
    expect([200, 201]).toContain(cancelled.status);
    expect(await stock(ctx.shopId)).toBe(0);

    // ── Every unit is in the ledger, and the ledger agrees with stock ───────
    const ledger = await asSystem(() =>
      prisma.stockLedger.findMany({ where: { productId: product.id }, orderBy: { createdAt: 'asc' } }),
    );
    const net = (shopId: string) =>
      ledger.filter((l) => l.shopId === shopId).reduce((sum, l) => sum + Number(l.inQty) - Number(l.outQty), 0);
    expect(net(ctx.shopId)).toBe(await stock(ctx.shopId));
    expect(net(storeB.id)).toBe(await stock(storeB.id));
    // 2 receipts, transfer out + in, 1 shipment, 3 POS sales, 1 return; no duplicates from the replay.
    expect(ledger).toHaveLength(2 + 2 + 1 + 3 + 1);
    expect(ledger.every((l) => Number(l.balanceQty) >= 0)).toBe(true);
    expect(await asSystem(() => prisma.auditLog.count({ where: { companyId: ctx.companyId, entityType: 'SALES_ORDER', entityId: so.id } }))).toBeGreaterThan(0);

    // ── Reports see the same numbers ────────────────────────────────────────
    const inventory = (shopId: string) =>
      api.get('/api/v1/reports/inventory').query({ shop_id: shopId });
    const rowA = ok<Array<{ product_id: string; current_stock: string | number }>>(await inventory(ctx.shopId), 200).find(
      (r) => r.product_id === product.id,
    );
    const rowB = ok<Array<{ product_id: string; current_stock: string | number }>>(await inventory(storeB.id), 200).find(
      (r) => r.product_id === product.id,
    );
    expect(Number(rowA?.current_stock ?? 0)).toBe(0);
    expect(Number(rowB?.current_stock ?? 0)).toBe(4);
  });
});
