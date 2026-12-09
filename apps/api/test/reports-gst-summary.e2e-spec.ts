import type { INestApplication } from '@nestjs/common';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { asSystem, EXPECTED, ok, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type Tax = { taxable: number; cgst: number; sgst: number; igst: number; cess: number; tax: number };
type GstSummary = {
  period: { from: string; to: string };
  shopId: string | null;
  outward: Tax & { invoices: number };
  b2b: Tax & { invoices: number };
  b2c: Tax & { invoices: number };
  byRate: (Tax & { rate: number })[];
  hsn: (Tax & { hsnCode: string; quantity: number })[];
  creditNotes: Tax & { count: number };
  net: Tax;
  reconciliation: {
    unreconciledInvoices: { invoiceNumber: string; headerTax: number; lineTax: number }[];
    invoicesWithoutLines: string[];
    invalidCustomerGstins: { invoiceNumber: string; taxId: string }[];
  };
};

const DAY = 86_400_000;
const VALID_GSTIN = `29ABCDE1234F1Z${gstinCheckChar('29ABCDE1234F1Z')}`;
const tax = (t: Partial<Tax>): Tax => ({ taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, tax: 0, ...t });

/**
 * GST summary: outward supplies on issued invoices by rate, HSN and B2B/B2C, the GST reversed by credit notes, the
 * net, and the invoices that do not reconcile. A basis for GSTR-1/3B, not a filing.
 */
describe('Report: GST summary (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let other: ReportCompany;
  let posHsn: string;
  const today = todayDateString();
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    const prisma = app.get(PrismaService);
    main = await seedReportCompany(app);
    other = await seedOtherCompany(app);
    const tag = main.companyId.slice(0, 6).toUpperCase();
    const customer = async (suffix: string, taxId: string) => {
      const made = ok<{ id: string }>(await main.api.post('/api/v1/customers').send({ customerCode: `GST-${tag}-${suffix}`, customerName: `GST ${suffix} ${tag}`, shopId: main.shopId, phone: '+94771234572' }));
      await asSystem(() => prisma.customer.update({ where: { id: made.id }, data: { taxId } }));
      return made.id;
    };
    const business = await customer('B2B', VALID_GSTIN);
    const mistyped = await customer('BAD', 'BADGSTIN123');
    const day = new Date(`${today}T00:00:00.000Z`);
    const line = (hsnCode: string, quantity: number, gstRate: number, taxableValue: number, t: { cgst?: number; sgst?: number; igst?: number }) => ({
      lineNo: 1, description: `HSN ${hsnCode}`, hsnCode, quantity, uom: 'PCS', unitPrice: taxableValue / quantity, gstRate, taxableValue,
      cgstAmount: t.cgst ?? 0, sgstAmount: t.sgst ?? 0, igstAmount: t.igst ?? 0,
      lineValue: taxableValue + (t.cgst ?? 0) + (t.sgst ?? 0) + (t.igst ?? 0),
    });
    const invoice = (invoiceNumber: string, customerId: string, args: { taxAmount: number; total: number; lines: ReturnType<typeof line>[]; status?: 'ISSUED' | 'DRAFT'; date?: Date }) =>
      prisma.invoiceHeader.create({
        data: { invoiceNumber, invoiceDate: args.date ?? day, customerId, shopId: main.shopId, status: args.status ?? 'ISSUED', taxAmount: args.taxAmount, totalValue: args.total, items: { create: args.lines } },
      });

    await asSystem(async () => {
      posHsn = (await prisma.product.findUniqueOrThrow({ where: { id: main.productA.id } })).hsnCode?.trim() || 'UNSPECIFIED';
      // B2B at 18% (CGST + SGST): 100 taxable, 18 GST.
      await invoice('INV-GST-B2B', business, { taxAmount: 18, total: 118, lines: [line('8471', 2, 18, 100, { cgst: 9, sgst: 9 })] });
      // B2C at 12% (IGST): 50 taxable, 6 GST.
      await invoice('INV-GST-IGST', main.customerId, { taxAmount: 6, total: 56, lines: [line('8471', 1, 12, 50, { igst: 6 })] });
      // Header says 10 of tax, the line carries 1; the buyer's tax id is not a GSTIN, so it counts as B2C.
      await invoice('INV-GST-MISMATCH', mistyped, { taxAmount: 10, total: 30, lines: [line('9999', 1, 5, 20, { cgst: 0.5, sgst: 0.5 })] });
      // A manual invoice with no lines to report GST from.
      await invoice('INV-GST-NOLINES', main.customerId, { taxAmount: 0, total: 40, lines: [] });
      // Not issued, and issued outside the period: neither counts.
      await invoice('INV-GST-DRAFT', business, { taxAmount: 18, total: 118, status: 'DRAFT', lines: [line('8471', 2, 18, 100, { cgst: 9, sgst: 9 })] });
      await invoice('INV-GST-OLD', business, { taxAmount: 18, total: 118, date: new Date(day.getTime() - 40 * DAY), lines: [line('8471', 2, 18, 100, { cgst: 9, sgst: 9 })] });
      // A credit note reversing 50 taxable and 9 GST, and a draft one that reverses nothing yet.
      await prisma.creditNote.createMany({
        data: [
          { creditNumber: 'CN-GST-1', creditDate: day, shopId: main.shopId, customerId: business, status: 'ISSUED', amount: 59, taxableValue: 50, cgstAmount: 4.5, sgstAmount: 4.5 },
          { creditNumber: 'CN-GST-2', creditDate: day, shopId: main.shopId, customerId: business, status: 'DRAFT', amount: 59, taxableValue: 50, cgstAmount: 4.5, sgstAmount: 4.5 },
        ],
      });
    });
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const gst = async (company: ReportCompany, query = `?from=${today}&to=${today}`) =>
    unwrap<GstSummary>((await company.api.get(`/api/v1/reports/gst-summary${query}`).expect(200)).body);

  it('splits outward supplies by B2B/B2C, rate and HSN, and nets off credit notes', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await gst(main);
    expect(report.period).toEqual({ from: today, to: today });
    // POS sale (59.97 at 0%), B2B, IGST and mismatch invoices; the one without lines is listed, not counted.
    expect(report.outward).toEqual({ invoices: 4, ...tax({ taxable: 229.97, cgst: 9.5, sgst: 9.5, igst: 6, tax: 25 }) });
    expect(report.b2b).toEqual({ invoices: 1, ...tax({ taxable: 100, cgst: 9, sgst: 9, tax: 18 }) });
    expect(report.b2c).toEqual({ invoices: 3, ...tax({ taxable: 129.97, cgst: 0.5, sgst: 0.5, igst: 6, tax: 7 }) });
    expect(report.byRate).toEqual([
      { rate: 0, ...tax({ taxable: EXPECTED.sale.total }) },
      { rate: 5, ...tax({ taxable: 20, cgst: 0.5, sgst: 0.5, tax: 1 }) },
      { rate: 12, ...tax({ taxable: 50, igst: 6, tax: 6 }) },
      { rate: 18, ...tax({ taxable: 100, cgst: 9, sgst: 9, tax: 18 }) },
    ]);
    const hsn = Object.fromEntries(report.hsn.map((h) => [h.hsnCode, h]));
    expect(Object.keys(hsn).sort()).toEqual(['8471', '9999', posHsn].sort());
    expect(hsn['8471']).toEqual({ hsnCode: '8471', quantity: 3, ...tax({ taxable: 150, cgst: 9, sgst: 9, igst: 6, tax: 24 }) });
    expect(hsn['9999']).toEqual({ hsnCode: '9999', quantity: 1, ...tax({ taxable: 20, cgst: 0.5, sgst: 0.5, tax: 1 }) });
    expect(hsn[posHsn]).toMatchObject({ quantity: EXPECTED.sale.quantity, taxable: EXPECTED.sale.total, tax: 0 });
    expect(report.creditNotes).toEqual({ count: 1, ...tax({ taxable: 50, cgst: 4.5, sgst: 4.5, tax: 9 }) });
    expect(report.net).toEqual(tax({ taxable: 179.97, cgst: 5, sgst: 5, igst: 6, tax: 16 }));
  });

  it('lists the invoices that do not reconcile', async () => {
    if (!E2E_DB_ENABLED) return;
    const { reconciliation } = await gst(main);
    expect(reconciliation).toEqual({
      unreconciledInvoices: [{ invoiceNumber: 'INV-GST-MISMATCH', headerTax: 10, lineTax: 1 }],
      invoicesWithoutLines: ['INV-GST-NOLINES'],
      invalidCustomerGstins: [{ invoiceNumber: 'INV-GST-MISMATCH', taxId: 'BADGSTIN123' }],
    });
  });

  it('covers the period and shop asked for', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = new Date(new Date(`${today}T00:00:00.000Z`).getTime() - 45 * DAY).toISOString().slice(0, 10);
    const wide = await gst(main, `?from=${from}&to=${today}`);
    expect(wide.b2b).toMatchObject({ invoices: 2, taxable: 200, tax: 36 });
    const shop = await gst(main, `?from=${today}&to=${today}&shop_id=${main.shopId}`);
    expect(shop.shopId).toBe(main.shopId);
    expect(shop.outward.invoices).toBe(4);
    expect((await gst(main, '?from=2020-01-01&to=2020-01-31')).outward).toEqual({ invoices: 0, ...tax({}) });
  });

  it('refuses missing, impossible or reversed dates', async () => {
    if (!E2E_DB_ENABLED) return;
    await main.api.get('/api/v1/reports/gst-summary').expect(400);
    await main.api.get(`/api/v1/reports/gst-summary?from=${today}`).expect(400);
    await main.api.get('/api/v1/reports/gst-summary?from=2026-02-30&to=2026-03-05').expect(400);
    await main.api.get('/api/v1/reports/gst-summary?from=2026-03-05&to=2026-03-01').expect(400);
    await main.api.get('/api/v1/reports/gst-summary?from=05-03-2026&to=2026-03-10').expect(400);
  });

  it('answers a company with no invoices with zeros', async () => {
    if (!E2E_DB_ENABLED) return;
    const report = await gst(await seedEmptyCompany(app));
    expect(report.outward).toEqual({ invoices: 0, ...tax({}) });
    expect(report.b2b.invoices + report.b2c.invoices).toBe(0);
    expect(report.byRate).toEqual([]);
    expect(report.hsn).toEqual([]);
    expect(report.creditNotes).toEqual({ count: 0, ...tax({}) });
    expect(report.net).toEqual(tax({}));
    expect(report.reconciliation).toEqual({ unreconciledInvoices: [], invoicesWithoutLines: [], invalidCustomerGstins: [] });
  });

  it("never counts another company's invoices", async () => {
    if (!E2E_DB_ENABLED) return;
    // The other company's one POS sale: 1 × 19.99 at 0%.
    const theirs = await gst(other);
    expect(theirs.outward).toEqual({ invoices: 1, ...tax({ taxable: 19.99 }) });
    expect(theirs.creditNotes.count).toBe(0);
    expect((await gst(main)).outward.invoices).toBe(4);
    await main.api.get(`/api/v1/reports/gst-summary?from=${today}&to=${today}&shop_id=${other.shopId}`).expect(403);
  });
});
