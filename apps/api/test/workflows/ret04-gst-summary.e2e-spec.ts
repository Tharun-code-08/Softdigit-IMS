import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { gstinCheckChar } from '../../src/common/utils/gstin';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from '../helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from '../helpers/e2e-http';
import { seedWorkflowMasterData } from '../helpers/workflow-fixture';

const gstin = (first14: string) => first14 + gstinCheckChar(first14);

type Row = { taxable: number; cgst: number; sgst: number; igst: number; tax: number };
type Summary = {
  outward: Row & { invoices: number };
  b2b: Row & { invoices: number };
  b2c: Row & { invoices: number };
  byRate: Array<Row & { rate: number }>;
  hsn: Array<Row & { hsnCode: string; quantity: number }>;
  creditNotes: Row & { count: number };
  net: Row;
  reconciliation: {
    unreconciledInvoices: unknown[];
    invoicesWithoutLines: string[];
    invalidCustomerGstins: Array<{ invoiceNumber: string; taxId: string }>;
  };
};

/**
 * RET-04 (#208): intra- and inter-state sales, B2B and B2C, a return with its
 * credit note, and the GST summary that must reconcile to the invoices and credit
 * notes to the paisa.
 */
describe('RET-04 GST scenarios and the GST summary (e2e)', () => {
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

  it('splits CGST/SGST and IGST by place of supply, and the summary reconciles to invoices and credit notes', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const tag = uniqueCode('R4');

    // A Tamil Nadu store, an 18% product in stock.
    ok(await api.patch(`/api/v1/shops/${ctx.shopId}`).send({ taxId: gstin('33AAACH7409R1Z') }), 200);
    const product = ok<{ id: string }>(
      await api.post('/api/v1/products').send({
        productCode: `GST-${tag}`.slice(0, 40),
        description: `GST item ${tag}`,
        uom: 'PCS',
        category: 'e2e',
        hsnCode: '8471',
        gstRate: 18,
        purchasePrice: 60,
        sellingPrice: 100,
        plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }],
      }),
      201,
    );
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: today,
        shopId: ctx.shopId,
        supplierName: 'RET-04 Supplier',
        items: [grLineItem({ productId: product.id, storageLocationId: ctx.storageLocationId, quantity: 50, purchaseRate: 60 })],
      }),
      201,
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`), 201);

    const customer = async (name: string, taxId?: string) =>
      ok<{ id: string }>(
        await api.post('/api/v1/customers').send({
          customerCode: `${name}-${tag}`.slice(0, 30),
          customerName: `${name} ${tag}`,
          email: `${name.toLowerCase()}-${tag.toLowerCase()}@e2e.local`,
          phone: '+919000000003',
          shopId: ctx.shopId,
          ...(taxId ? { taxId } : {}),
        }),
        201,
      ).id;
    const walkIn = await customer('B2C');
    const tnBusiness = await customer('TN', gstin('33ABCDE1234F1Z'));
    const mhBusiness = await customer('MH', '27AAPFU0939F1ZV');
    const typo = await customer('TYPO', '33ABCDE1234F1ZX'); // wrong check character

    /** Sales order at 18%, confirmed and invoiced; returns the invoice. */
    const sell = async (customerId: string, quantity: number, unitPrice: number, discountAmount = 0) => {
      const so = ok<{ id: string; taxAmount: string; totalValue: string; gstSupplyType: string }>(
        await api.post('/api/v1/sales-orders').send({
          shopId: ctx.shopId,
          orderDate: today,
          customerId,
          items: [{ productId: product.id, quantity, unitPrice, discountAmount, taxRate: 0.18 }],
        }),
        201,
      );
      ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`), 201);
      const invoice = ok<{ invoice?: { id: string }; id?: string }>(
        await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId, salesOrderId: so.id, invoiceDate: today, totalValue: Number(so.totalValue) }),
        201,
      );
      return { so, invoiceId: (invoice.invoice?.id ?? invoice.id) as string };
    };

    const b2c = await sell(walkIn, 3, 33.33); // rounding: 99.99 taxable, 18.00 tax
    const intra = await sell(tnBusiness, 2, 100, 10); // 190 taxable after discount
    const inter = await sell(mhBusiness, 1, 100);
    const bad = await sell(typo, 1, 100);
    expect([b2c, intra, bad].map((s) => s.so.gstSupplyType)).toEqual(['INTRA_STATE', 'INTRA_STATE', 'INTRA_STATE']);
    expect(inter.so.gstSupplyType).toBe('INTER_STATE');

    // Line GST as stored: intra-state splits CGST = SGST, inter-state is IGST.
    const items = await TenantContext.runWithSystemAccess(() =>
      prisma.salesOrderItem.findMany({ where: { soHeaderId: { in: [intra.so.id, inter.so.id] } } }),
    );
    const intraLine = items.find((i) => i.soHeaderId === intra.so.id)!;
    const interLine = items.find((i) => i.soHeaderId === inter.so.id)!;
    expect([Number(intraLine.cgstRate), Number(intraLine.sgstRate), Number(intraLine.igstRate)]).toEqual([9, 9, 0]);
    expect([Number(interLine.cgstRate), Number(interLine.sgstRate), Number(interLine.igstRate)]).toEqual([0, 0, 18]);
    expect(Number(b2c.so.taxAmount)).toBe(18); // 99.99 x 18% = 17.9982, rounded once

    // Return 1 unit of the inter-state sale: its credit note reverses IGST.
    const invoiceRow = await TenantContext.runWithSystemAccess(() => prisma.invoiceHeader.findUniqueOrThrow({ where: { id: inter.invoiceId } }));
    const ret = ok<{ id: string }>(
      await api.post('/api/v1/returns/customer').send({
        shopId: ctx.shopId,
        returnDate: today,
        customerId: mhBusiness,
        invoiceId: invoiceRow.id,
        reason: 'Defective',
        items: [{ productId: product.id, quantity: 1, unitPrice: 100 }],
      }),
      201,
    );
    ok(await api.post(`/api/v1/returns/customer/${ret.id}/post`), 201);

    // ── The summary ─────────────────────────────────────────────────────────
    const summary = ok<Summary>(await api.get('/api/v1/reports/gst-summary').query({ from: today, to: today, shop_id: ctx.shopId }), 200);
    const invoices = await TenantContext.runWithSystemAccess(() =>
      prisma.invoiceHeader.findMany({ where: { shopId: ctx.shopId, invoiceDate: new Date(today) } }),
    );
    const credits = await TenantContext.runWithSystemAccess(() => prisma.creditNote.findMany({ where: { shopId: ctx.shopId } }));
    const sum = (xs: Array<{ toString(): string }>) => Math.round(xs.reduce<number>((s, x) => s + Number(x), 0) * 100) / 100;

    // Reconciles to the invoices: tax = sum of invoice tax; taxable + tax = sum of invoice totals.
    expect(summary.outward.invoices).toBe(4);
    expect(summary.outward.tax).toBe(sum(invoices.map((i) => i.taxAmount)));
    expect(Math.round((summary.outward.taxable + summary.outward.tax) * 100) / 100).toBe(sum(invoices.map((i) => i.totalValue)));
    expect(summary.outward).toMatchObject({ taxable: 99.99 + 190 + 100 + 100, cgst: 9 + 17.1 + 9, sgst: 9 + 17.1 + 9, igst: 18 });
    // B2B is the two valid GSTINs; the typo is reported as B2C and listed.
    expect(summary.b2b.invoices).toBe(2);
    expect(summary.b2c.invoices).toBe(2);
    expect(summary.reconciliation.invalidCustomerGstins.map((r) => r.taxId)).toEqual(['33ABCDE1234F1ZX']);
    expect(summary.reconciliation.unreconciledInvoices).toEqual([]);
    expect(summary.byRate.map((r) => r.rate)).toEqual([18]);
    expect(summary.hsn).toEqual([expect.objectContaining({ hsnCode: '8471', quantity: 7 })]);
    // Credit notes: the IGST return, and the net after it.
    expect(summary.creditNotes).toMatchObject({ count: 1, taxable: 100, igst: 18, cgst: 0, sgst: 0 });
    expect(summary.creditNotes.taxable + summary.creditNotes.tax).toBe(sum(credits.map((c) => c.amount)));
    expect(summary.net).toMatchObject({ igst: 0, taxable: Math.round((summary.outward.taxable - 100) * 100) / 100 });

    // Bad input is 400; another company's store is out of scope.
    await api.get('/api/v1/reports/gst-summary').query({ from: today }).expect(400);
    const other = await seedWorkflowMasterData(app);
    await api.get('/api/v1/reports/gst-summary').query({ from: today, to: today, shop_id: other.shopId }).expect(403);
  });
});
