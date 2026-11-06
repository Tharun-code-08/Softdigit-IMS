import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from '../helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from '../helpers/e2e-http';
import { seedWorkflowMasterData } from '../helpers/workflow-fixture';

/**
 * RET-06 (#210): sales and purchase returns reverse stock and money exactly once.
 * Partial and full customer returns, a damaged line written off to the damaged
 * register instead of restocked, a supplier return that debits the supplier's
 * bill, and posting or acknowledging twice (or at once) never writing ledger
 * movements twice. Statements reconcile to open balances.
 */
describe('RET-06 sales and purchase returns (e2e)', () => {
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

  const ok = <T>(res: Response, status: number): T => {
    if (res.status !== status) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('reverses stock and money once for customer and supplier returns', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const tag = uniqueCode('R6');
    const supplier = await asSystem(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));

    const product = ok<{ id: string }>(
      await api.post('/api/v1/products').send({
        productCode: `RTN-${tag}`.slice(0, 40),
        description: `Return item ${tag}`,
        uom: 'PCS',
        category: 'e2e',
        gstRate: 0,
        purchasePrice: 50,
        sellingPrice: 100,
        plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }],
      }),
      201,
    );
    const stock = async () =>
      Number((await asSystem(() => prisma.stockSummary.findUnique({ where: { shopId_productId: { shopId: ctx.shopId, productId: product.id } } })))?.currentStock ?? 0);
    const ledger = () => asSystem(() => prisma.stockLedger.findMany({ where: { productId: product.id, shopId: ctx.shopId } }));
    const ledgerNet = async () => (await ledger()).reduce((s, r) => s + Number(r.inQty) - Number(r.outQty), 0);
    const expectStock = async (qty: number) => {
      expect({ summary: await stock(), ledger: await ledgerNet() }).toEqual({ summary: qty, ledger: qty });
    };

    // ── Purchase 40 at 50 from the supplier, billed 2000, paid 1000 ─────────
    const po = ok<{ id: string }>(
      await api.post('/api/v1/purchase-orders').send({ poDate: today, shopId: ctx.shopId, supplier: supplier.supplierName, items: [{ productId: product.id, orderQty: 40, rate: 50 }] }),
      201,
    );
    ok(await api.post(`/api/v1/purchase-orders/${po.id}/confirm`), 201);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: today,
        shopId: ctx.shopId,
        purchaseOrderId: po.id,
        supplierName: supplier.supplierName,
        items: [grLineItem({ productId: product.id, storageLocationId: ctx.storageLocationId, quantity: 40, purchaseRate: 50 })],
      }),
      201,
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`), 201);
    await expectStock(40);
    const bill = ok<{ id: string; totalValue: string }>(
      await api.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).send({ supplierId: ctx.supplierId, billDate: today }),
      201,
    );
    expect(Number(bill.totalValue)).toBe(2000);
    ok(await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 1000, paymentDate: today, method: 'BANK' }), 201);

    // ── Sell 10, invoiced at 100 ────────────────────────────────────────────
    const so = ok<{ id: string; totalValue: string }>(
      await api.post('/api/v1/sales-orders').send({
        shopId: ctx.shopId,
        orderDate: today,
        customerId: ctx.customerId,
        items: [{ productId: product.id, quantity: 10, unitPrice: 100, discountAmount: 0, taxRate: 0 }],
      }),
      201,
    );
    ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`), 201);
    const inv = ok<{ invoice?: { id: string }; id?: string }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, salesOrderId: so.id, invoiceDate: today, totalValue: Number(so.totalValue) }),
      201,
    );
    const invoiceId = (inv.invoice?.id ?? inv.id) as string;
    // Issue the goods so stock reflects the sale.
    const soRow = await asSystem(() => prisma.salesOrderHeader.findUniqueOrThrow({ where: { id: so.id }, include: { items: true } }));
    ok(await api.post(`/api/v1/sales-orders/${so.id}/items/${soRow.items[0].id}/fulfill`).send({ quantity: 10 }), 201);
    await expectStock(30);

    const customerReturn = async (lines: Array<{ quantity: number; condition?: 'SELLABLE' | 'DAMAGED' }>) =>
      ok<{ id: string; returnNumber: string }>(
        await api.post('/api/v1/returns/customer').send({
          shopId: ctx.shopId,
          returnDate: today,
          customerId: ctx.customerId,
          invoiceId,
          reason: 'Customer return',
          items: lines.map((l) => ({ productId: product.id, unitPrice: 100, ...l })),
        }),
        201,
      );
    const damagedQty = async () =>
      (await asSystem(() => prisma.damagedStock.findMany({ where: { shopId: ctx.shopId, productId: product.id, status: 'POSTED' } }))).reduce(
        (s, r) => s + Number(r.damagedQuantity),
        0,
      );

    // ── Partial customer return: 2 sellable + 1 damaged, posted twice at once ─
    const r1 = await customerReturn([{ quantity: 2 }, { quantity: 1, condition: 'DAMAGED' }]);
    const posts = await Promise.all([1, 2, 3].map(() => api.post(`/api/v1/returns/customer/${r1.id}/post`)));
    expect(posts.filter((r) => r.status === 201).length).toBeGreaterThanOrEqual(1);
    expect(posts.every((r) => [201, 409].includes(r.status))).toBe(true);
    // Replays after the fact are no-ops too.
    ok(await api.post(`/api/v1/returns/customer/${r1.id}/post`), 201);
    // Only the sellable 2 are back in stock; the damaged 1 is in the damaged register.
    await expectStock(32);
    expect(await damagedQty()).toBe(1);
    const r1Rows = (await ledger()).filter((r) => r.transactionRef === r1.returnNumber);
    expect(r1Rows.map((r) => Number(r.inQty)).sort()).toEqual([1, 2]);
    expect((await ledger()).filter((r) => r.transactionType === 'DAMAGE')).toHaveLength(1);
    const cn1 = await asSystem(() => prisma.creditNote.findMany({ where: { returnId: r1.id } }));
    expect(cn1).toHaveLength(1);
    expect(Number(cn1[0].amount)).toBe(300);

    // ── Returning the rest (7) is a full return; an eighth unit is refused ───
    const tooMany = await api.post('/api/v1/returns/customer').send({
      shopId: ctx.shopId, returnDate: today, customerId: ctx.customerId, invoiceId, reason: 'Too many',
      items: [{ productId: product.id, quantity: 8, unitPrice: 100 }],
    });
    expect(tooMany.status).toBe(400);
    const r2 = await customerReturn([{ quantity: 7 }]);
    ok(await api.post(`/api/v1/returns/customer/${r2.id}/post`), 201);
    await expectStock(39);
    const invoice = await asSystem(() => prisma.invoiceHeader.findUniqueOrThrow({ where: { id: invoiceId } }));
    expect([Number(invoice.creditedValue), invoice.status]).toEqual([1000, 'PAID']);

    // ── Supplier return of 6 against the receipt: debits the bill ───────────
    const grItem = await asSystem(() => prisma.goodsReceiptItem.findFirstOrThrow({ where: { grHeaderId: gr.id } }));
    const sr = ok<{ id: string; returnNumber: string; totalValue: string }>(
      await api.post('/api/v1/returns/supplier').send({
        shopId: ctx.shopId,
        returnDate: today,
        goodsReceiptId: gr.id,
        items: [{ goodsReceiptItemId: grItem.id, returnQty: 6, reasonCode: 'DAMAGED' }],
      }),
      201,
    );
    expect(Number(sr.totalValue)).toBe(300);
    // Posting directly is refused for receipt returns, and nothing moves until acknowledged.
    expect((await api.post(`/api/v1/returns/supplier/${sr.id}/post`)).status).toBe(400);
    ok(await api.post(`/api/v1/returns/supplier/${sr.id}/submit`), 201);
    await expectStock(39);
    const acks = await Promise.all([1, 2].map(() => api.post(`/api/v1/returns/supplier/${sr.id}/acknowledge`)));
    expect(acks.some((r) => r.status === 201)).toBe(true);
    expect(acks.every((r) => [201, 409].includes(r.status))).toBe(true);
    ok(await api.post(`/api/v1/returns/supplier/${sr.id}/acknowledge`), 201);
    await expectStock(33);
    expect((await ledger()).filter((r) => r.transactionRef === sr.returnNumber)).toHaveLength(1);
    // A posted return can't be cancelled.
    expect((await api.post(`/api/v1/returns/supplier/${sr.id}/cancel`)).status).toBe(400);
    await expectStock(33);

    const billRow = await asSystem(() => prisma.supplierBillHeader.findUniqueOrThrow({ where: { id: bill.id } }));
    expect([Number(billRow.paidValue), Number(billRow.debitedValue), billRow.status]).toEqual([1000, 300, 'PARTIALLY_PAID']);
    const srRow = await asSystem(() => prisma.supplierReturn.findUniqueOrThrow({ where: { id: sr.id } }));
    expect([Number(srRow.debitedAmount), srRow.supplierBillId]).toEqual([300, bill.id]);
    // Paying more than the 700 still owed is refused; paying it settles the bill.
    expect((await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 701, paymentDate: today })).status).toBe(400);
    ok(await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 700, paymentDate: today }), 201);
    expect((await asSystem(() => prisma.supplierBillHeader.findUniqueOrThrow({ where: { id: bill.id } }))).status).toBe('PAID');

    // ── Statements reconcile to open balances ───────────────────────────────
    const supplierStatement = ok<{ closingBalance: number; entries: Array<{ type: string; credit: number }> }>(
      await api.get(`/api/v1/statements/suppliers/${ctx.supplierId}`).query({ shop_id: ctx.shopId, date_from: today, date_to: today }),
      200,
    );
    expect(supplierStatement.closingBalance).toBe(0);
    expect(supplierStatement.entries.filter((e) => e.type === 'RETURN').map((e) => e.credit)).toEqual([300]);
    const customerStatement = ok<{ closingBalance: number }>(
      await api.get(`/api/v1/statements/customers/${ctx.customerId}`).query({ shop_id: ctx.shopId, date_from: today, date_to: today }),
      200,
    );
    expect(customerStatement.closingBalance).toBe(0);
  });
});
