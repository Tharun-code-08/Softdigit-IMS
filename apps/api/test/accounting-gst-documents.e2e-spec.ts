import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Overview = { itemTaxTemplates: { id: string; name: string }[] };
type Invoice = { id: string; invoiceNumber: string; totalValue: string; totalCess: string; customerId: string; items: { productId: string | null; gstRate: string; cgstAmount: string; cessAmount: string }[] };

/**
 * Documents and the GST engine (accounting roadmap slice 4.1b): invoices, credit
 * notes, POS sales, sales orders and supplier bills take any notified GST rate
 * (3% gold, 0.25%), take a product's rate and cess from its HSN code, and post
 * cess to the Output and Input Cess accounts; returns reverse it at the rates
 * charged, and the GST summary keeps cess apart from GST.
 */
describe('GST on documents (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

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

  it('charges 3% and cess from HSN codes on every document, posts cess, and reverses it', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const bal = (key: string) => accountBalance(app, ctx.companyId, accounts[key]);

    // HSN 7113 (jewellery) at the seeded 3%; HSN 8703 (cars) at 28% + 12% cess + ₹100 a unit.
    const overview = ok<Overview>(await api.get('/api/v1/accounting/tax'));
    const gst3 = overview.itemTaxTemplates.find((t) => t.name === 'GST 3%')!.id;
    const carRate = ok<{ id: string }>(await api.post('/api/v1/accounting/tax/item-tax-templates').send({ name: 'GST 28% + cess', gstRate: 28, cessRate: 12, cessPerUnit: 100 }));
    ok(await api.post('/api/v1/accounting/tax/hsn-codes').send({ code: '7113', itemTaxTemplateId: gst3 }));
    ok(await api.post('/api/v1/accounting/tax/hsn-codes').send({ code: '8703', itemTaxTemplateId: carRate.id }));
    const product = async (description: string, sellingPrice: number, hsnCode: string, gstRate: number) =>
      ok<{ id: string }>(
        await api.post('/api/v1/products').send({
          productCode: uniqueCode('P'),
          description,
          uom: 'NOS',
          category: 'e2e',
          purchasePrice: sellingPrice * 0.8,
          sellingPrice,
          hsnCode,
          gstRate,
          plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }],
        }),
      ).id;
    // The products' own rates (0% and 18%) lose to their HSN codes'.
    const gold = await product('Gold chain', 6000, '71131910', 0);
    const car = await product('Car', 500000, '87032291', 18);

    // An invoice: gold at 3% (CGST 1.5% + SGST 1.5%), the car at 28% with cess.
    const invoice = ok<Invoice>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ productId: gold, quantity: 10 }, { productId: car, quantity: 1 }] }),
    );
    const goldLine = invoice.items.find((i) => i.productId === gold)!;
    const carLine = invoice.items.find((i) => i.productId === car)!;
    expect([Number(goldLine.gstRate), Number(goldLine.cgstAmount), Number(goldLine.cessAmount)]).toEqual([3, 900, 0]);
    expect([Number(carLine.gstRate), Number(carLine.cgstAmount), Number(carLine.cessAmount)]).toEqual([28, 70000, 60100]);
    // 5,60,000 taxable + 1,800 + 1,40,000 GST + 60,100 cess.
    expect([Number(invoice.totalValue), Number(invoice.totalCess)]).toEqual([761900, 60100]);
    expect(await bal('output_cess')).toBe('-60100.00');
    expect(await bal('output_cgst')).toBe('-70900.00');
    expect(await bal('sales')).toBe('-560000.00');

    // A credit note for the car reverses its GST and cess.
    const note = ok<{ amount: string; cessAmount: string }>(
      await api.post('/api/v1/credit-notes').send({ customerId: ctx.customerId, invoiceId: invoice.id, reason: 'Car returned before delivery', items: [{ productId: car, quantity: 1 }] }),
    );
    expect([Number(note.amount), Number(note.cessAmount)]).toEqual([700100, 60100]);
    expect(await bal('output_cess')).toBe('0.00');
    expect(await bal('output_cgst')).toBe('-900.00');

    // Sales orders take any notified rate (0.25% splits 0.125 + 0.125) and refuse others.
    const bad = await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: today, customerId: ctx.customerId, items: [{ productId: gold, quantity: 1, unitPrice: 100, cgstRate: 3.5, sgstRate: 3.5 }] });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toMatch(/Combined GST must be one of/);
    const diamonds = ok<{ totalCgst: string; totalSgst: string; taxAmount: string }>(
      await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: today, customerId: ctx.customerId, items: [{ productId: gold, quantity: 1, unitPrice: 1001, cgstRate: 0.125, sgstRate: 0.125 }] }),
    );
    expect([Number(diamonds.totalCgst), Number(diamonds.totalSgst), Number(diamonds.taxAmount)]).toEqual([1.25, 1.25, 2.5]);
    // A sales order with cess, invoiced: the invoice carries the order's cess and posts it.
    const carOrder = ok<{ id: string; totalValue: string; totalCess: string }>(
      await api.post('/api/v1/sales-orders').send({
        shopId: ctx.shopId,
        orderDate: today,
        customerId: ctx.customerId,
        items: [{ productId: car, quantity: 1, unitPrice: 500000, cgstRate: 14, sgstRate: 14, cessRate: 12, cessPerUnit: 100 }],
      }),
    );
    expect(Number(carOrder.totalCess)).toBe(60100);
    ok(await api.post(`/api/v1/sales-orders/${carOrder.id}/confirm`));
    const fromOrder = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, salesOrderId: carOrder.id, invoiceDate: today }));
    expect([Number(fromOrder.totalValue), Number(fromOrder.totalCess), Number(fromOrder.items[0].cessAmount)]).toEqual([700100, 60100, 60100]);
    expect(await bal('output_cess')).toBe('-60100.00');

    // A registered supplier's bill line with only an HSN code takes its rate and cess; cess goes to Input Cess.
    // (A supplier without a GSTIN charges no GST unless the line gives a rate: 4.2a.)
    await asSystem(() => prisma.supplier.update({ where: { id: ctx.supplierId }, data: { taxId: '29AABCT1332L1ZA' } }));
    const bill = ok<{ totalValue: string; totalCess: string }>(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: ctx.supplierId,
        shopId: ctx.shopId,
        billDate: today,
        items: [{ description: 'Delivery van', accountId: accounts.furniture_fixtures, quantity: 1, unitCost: 500000, hsnCode: '87032291' }],
      }),
    );
    expect([Number(bill.totalValue), Number(bill.totalCess)]).toEqual([700100, 60100]);
    expect(await bal('input_cess')).toBe('60100.00');
    expect(await bal('input_cgst')).toBe('70000.00');

    // A POS sale of a car: the HSN rate and cess, on the order lines and the invoice, posted.
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: today,
        shopId: ctx.shopId,
        supplierName: 'Car Supplier',
        items: [grLineItem({ productId: car, storageLocationId: ctx.storageLocationId, quantity: 2, purchaseRate: 400000 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const lines = [{ productId: car, quantity: 1 }];
    const probe = await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: 0.01 }] });
    const posTotal = Number(JSON.stringify(probe.body).match(/invoice total \(([\d.]+)\)/)?.[1]);
    expect(posTotal).toBe(700100);
    const sale = ok<{ invoice: { id: string; totalCess: string; salesOrder: { items: { cessAmount: string }[] } } }>(
      await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: posTotal }] }),
    ).invoice;
    expect([Number(sale.totalCess), Number(sale.salesOrder.items[0].cessAmount)]).toEqual([60100, 60100]);
    expect(await bal('output_cess')).toBe('-120200.00');

    // Returning the car reverses its cess at the rates the sale charged (12% + ₹100 a unit).
    const ret = ok<{ id: string }>(
      await api.post('/api/v1/returns/customer').send({ shopId: ctx.shopId, returnDate: today, customerId: ctx.customerId, invoiceId: sale.id, reason: 'Unwanted', items: [{ productId: car, quantity: 1, unitPrice: 500000 }] }),
    );
    ok(await api.post(`/api/v1/returns/customer/${ret.id}/post`));
    const returnNote = await asSystem(() => prisma.creditNote.findFirstOrThrow({ where: { returnId: ret.id } }));
    expect([Number(returnNote.amount), Number(returnNote.cessAmount)]).toEqual([700100, 60100]);
    expect(await bal('output_cess')).toBe('-60100.00');

    // The GST summary keeps cess apart from GST, and every invoice still reconciles. All three car sales count,
    // including the invoice made with its own lines (it reads invoice lines first since slice 4.4c).
    const summary = ok<{ outward: { cess: number; tax: number }; reconciliation: { unreconciledInvoices: unknown[]; invoicesWithoutLines: string[] } }>(
      await api.get('/api/v1/reports/gst-summary').query({ from: today, to: today, shop_id: ctx.shopId }),
    );
    expect(summary.outward.cess).toBe(180300);
    expect(summary.reconciliation.unreconciledInvoices).toEqual([]);
    expect(summary.reconciliation.invoicesWithoutLines).toEqual([]);

    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);
  });
});
