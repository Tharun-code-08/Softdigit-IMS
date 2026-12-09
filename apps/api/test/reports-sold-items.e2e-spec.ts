import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { asSystem, EXPECTED, posSale, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type SoldItem = {
  invoice_number: string;
  invoice_date: string;
  customer: string;
  status: string;
  product_code: string;
  item: string;
  quantity: number;
  uom: string;
  unit_price: number;
  discount: number;
  taxable_value: number;
  tax: number;
  line_total: number;
};

const DAY = 86_400_000;

/** Sold items: one row per line sold on an issued sales invoice in a period (the Stock page download, one product's sales). */
describe('Report: sold items (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let other: ReportCompany;
  let customerName: string;
  let posInvoiceA: string;
  let posInvoiceB: string;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    const prisma = app.get(PrismaService);
    main = await seedReportCompany(app);
    other = await seedOtherCompany(app);
    // A second POS sale: 1 × Slow B at 40.
    posInvoiceB = (await posSale(app, main, main.productB.id, 1)).id;
    const yesterday = new Date(new Date(`${todayDateString()}T00:00:00.000Z`).getTime() - DAY);
    await asSystem(async () => {
      customerName = (await prisma.customer.findUniqueOrThrow({ where: { id: main.customerId } })).customerName;
      const invoices = await prisma.invoiceHeader.findMany({ where: { shopId: main.shopId }, select: { id: true, invoiceNumber: true } });
      posInvoiceA = invoices.find((i) => i.id !== posInvoiceB)!.invoiceNumber;
      posInvoiceB = invoices.find((i) => i.id === posInvoiceB)!.invoiceNumber;
      // An invoice with its own lines (not a POS sale), issued yesterday: 2 × Widget A at 25 with 18% GST.
      const line = { lineNo: 1, productId: main.productA.id, description: 'Widget A (invoice line)', quantity: 2, uom: 'PCS', unitPrice: 25, gstRate: 18, taxableValue: 50, cgstAmount: 4.5, sgstAmount: 4.5, lineValue: 59 };
      await prisma.invoiceHeader.create({
        data: { invoiceNumber: 'INV-SOLD-OWN', invoiceDate: yesterday, customerId: main.customerId, shopId: main.shopId, status: 'ISSUED', totalValue: 59, taxAmount: 9, items: { create: [line] } },
      });
      // Not issued: a draft is not a sale.
      await prisma.invoiceHeader.create({
        data: { invoiceNumber: 'INV-SOLD-DRAFT', invoiceDate: yesterday, customerId: main.customerId, shopId: main.shopId, status: 'DRAFT', totalValue: 59, items: { create: [line] } },
      });
    });
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const sold = async (company: ReportCompany, query = '') =>
    unwrap<SoldItem[]>((await company.api.get(`/api/v1/reports/sold-items${query}`).expect(200)).body);

  it('lists every line sold, from POS sales and from invoices with their own lines', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = await sold(main);
    // Oldest invoice first; the draft is left out.
    expect(rows.map((r) => [r.invoice_number, r.product_code])).toEqual([
      ['INV-SOLD-OWN', main.productA.code],
      [posInvoiceA, main.productA.code],
      [posInvoiceB, main.productB.code],
    ]);
    expect(rows[0]).toMatchObject({ customer: customerName, status: 'ISSUED', quantity: 2, unit_price: 25, discount: 0, taxable_value: 50, tax: 9, line_total: 59 });
    // A POS invoice has no lines of its own; its sales order's lines are the ones sold.
    expect(rows[1]).toMatchObject({
      customer: customerName,
      status: 'PAID',
      item: main.productA.description,
      quantity: EXPECTED.widgetA.sold,
      // Products keep their unit in lower case ('PCS' is saved as 'pcs').
      uom: 'pcs',
      unit_price: EXPECTED.widgetA.sellingPrice,
      discount: 0,
      taxable_value: EXPECTED.sale.total,
      tax: 0,
      line_total: EXPECTED.sale.total,
    });
    expect(rows[1].invoice_date.slice(0, 10)).toBe(todayDateString());
    expect(rows[2]).toMatchObject({ quantity: 1, unit_price: 40, line_total: 40 });
  });

  it("narrows to one product's sales and to a date range", async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await sold(main, `?product_id=${main.productA.id}`)).map((r) => r.invoice_number)).toEqual(['INV-SOLD-OWN', posInvoiceA]);
    expect((await sold(main, `?product_id=${main.productB.id}`)).map((r) => r.invoice_number)).toEqual([posInvoiceB]);
    const today = todayDateString();
    expect((await sold(main, `?date_from=${today}&date_to=${today}`)).map((r) => r.invoice_number)).toEqual([posInvoiceA, posInvoiceB]);
    expect(await sold(main, '?date_from=2020-01-01&date_to=2020-01-31')).toEqual([]);
    expect((await sold(main, `?shop_id=${main.shopId}`)).length).toBe(3);
  });

  it('refuses a product id that is not a UUID, and a shop of another company', async () => {
    if (!E2E_DB_ENABLED) return;
    await main.api.get('/api/v1/reports/sold-items?product_id=widget-a').expect(400);
    await main.api.get(`/api/v1/reports/sold-items?shop_id=${other.shopId}`).expect(403);
  });

  it('answers a company with no sales with no rows', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await sold(await seedEmptyCompany(app))).toEqual([]);
  });

  it("never shows another company's sales", async () => {
    if (!E2E_DB_ENABLED) return;
    const theirs = await sold(other);
    expect(theirs.map((r) => [r.product_code, r.quantity])).toEqual([[other.productA.code, 1]]);
    const mine = await sold(main);
    expect(mine.map((r) => r.product_code)).not.toContain(other.productA.code);
    expect(await sold(main, `?product_id=${other.productA.id}`)).toEqual([]);
  });
});
