import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { financialYearOf } from '../src/common/utils/gst-invoice-type';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Invoice = { id: string; invoiceNumber: string; invoiceType: string; placeOfSupply: string | null; lutId: string | null; totalValue: string; taxAmount: string; totalIgst: string; totalCgst: string; exportCountry: string | null; exportPortCode: string | null; shippingBillNumber: string | null; shippingBillDate: string | null };
const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * Exports and SEZ supplies (accounting roadmap 2, slice 9.3): letters of undertaking; exports with IGST and under LUT,
 * supplies to an SEZ unit, and who each may be to; the port and shipping bill added afterwards; debit and credit notes
 * following their invoice; GSTR-1 table 6A and the SEZ invoice types; GSTR-3B 3.1(b); and an export's e-way bill made from
 * the invoice to the port.
 */
describe('Exports and SEZ supplies (e2e)', () => {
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
  const refused = (res: Response, status: number, text: string) => {
    expect(res.status).toBe(status);
    expect(JSON.stringify(res.body)).toContain(text);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('invoices exports and SEZ supplies, under a LUT or with IGST, and reports them', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const fy = financialYearOf(new Date(`${today}T00:00:00Z`));
    await activateBooks(app, ctx);
    const ownGstin = gstin('29AAACW1234K1Z');
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: ownGstin } }));
    const customer = (name: string, data: { taxId?: string; country?: string }) =>
      asSystem(() => prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `${name} ${uniqueCode('')}`, ...data } }));
    const abroad = await customer('Dubai Imports', { country: 'United Arab Emirates' });
    const sez = await customer('Bengaluru SEZ Unit', { taxId: gstin('29AAACS1234E1Z') });
    const local = await customer('Mysore Traders', { taxId: gstin('29AABCT1332L1Z') });
    const shirts = (quantity: number, unitPrice: number) => ({ description: 'Cotton T-shirts', hsnCode: '610910', quantity, unitPrice, gstRate: 5 });
    const invoice = (body: object) => api.post('/api/v1/invoices').send({ shopId: ctx.shopId, invoiceDate: today, ...body });

    // Under a LUT without one: refused, saying what to do.
    refused(await invoice({ customerId: abroad.id, invoiceType: 'EXPORT_UNDER_LUT', exportCountry: 'AE', items: [shirts(100, 2000)] }), 400, 'has no letter of undertaking covering');

    // Letters of undertaking: one per GSTIN and year, inside that year.
    refused(await api.post('/api/v1/accounting/tax/luts').send({ gstin: ownGstin, financialYear: '2026-28', referenceNumber: 'AD290426000123X' }), 400, 'Write the financial year as 2026-27');
    refused(await api.post('/api/v1/accounting/tax/luts').send({ gstin: gstin('07AAACX9999X1Z'), financialYear: fy, referenceNumber: 'AD290426000123X' }), 400, 'not one of your GSTINs');
    const lut = ok<{ id: string; validFrom: string; validTo: string }>(await api.post('/api/v1/accounting/tax/luts').send({ gstin: ownGstin, financialYear: fy, referenceNumber: 'ad290426000123x' }));
    expect(lut.validFrom).toBe(`${fy.slice(0, 4)}-04-01`);
    refused(await api.post('/api/v1/accounting/tax/luts').send({ gstin: ownGstin, financialYear: fy, referenceNumber: 'AD290426000999X' }), 409, 'already has a letter of undertaking');

    // Who each may be to, and what an export must name.
    refused(await invoice({ customerId: local.id, invoiceType: 'EXPORT_WITH_TAX', exportCountry: 'AE', items: [shirts(1, 100)] }), 400, 'an export is to a buyer abroad');
    refused(await invoice({ customerId: abroad.id, invoiceType: 'SEZ_WITH_TAX', items: [shirts(1, 100)] }), 400, "needs the customer's GSTIN");
    refused(await invoice({ customerId: abroad.id, invoiceType: 'EXPORT_WITH_TAX', items: [shirts(1, 100)] }), 400, 'names its country of destination');
    refused(await invoice({ customerId: local.id, exportCountry: 'AE', items: [shirts(1, 100)] }), 400, 'Only an export has a country of destination');

    // Under the LUT: supplied outside India, the rate kept, no IGST.
    const underLut = ok<Invoice>(await invoice({ customerId: abroad.id, invoiceType: 'EXPORT_UNDER_LUT', exportCountry: 'ae', items: [shirts(100, 2000)] }));
    expect(underLut).toMatchObject({ invoiceType: 'EXPORT_UNDER_LUT', placeOfSupply: '96', lutId: lut.id, exportCountry: 'AE', taxAmount: '0', totalValue: '200000' });
    // With IGST, port and shipping bill given at once.
    const withTax = ok<Invoice>(await invoice({ customerId: abroad.id, invoiceType: 'EXPORT_WITH_TAX', exportCountry: 'AE', exportPortCode: 'INMAA1', shippingBillNumber: '1234567', shippingBillDate: today, items: [shirts(10, 1000)] }));
    expect(withTax).toMatchObject({ placeOfSupply: '96', lutId: null, totalIgst: '500', totalCgst: '0', exportPortCode: 'INMAA1' });
    // To an SEZ unit in the same state: IGST, here none under the LUT.
    const toSez = ok<Invoice>(await invoice({ customerId: sez.id, invoiceType: 'SEZ_UNDER_LUT', items: [shirts(20, 1000)] }));
    expect(toSez).toMatchObject({ invoiceType: 'SEZ_UNDER_LUT', placeOfSupply: '29', lutId: lut.id, taxAmount: '0' });

    // The port and shipping bill added once customs give them; not before the invoice, not on a non-export.
    refused(await api.patch(`/api/v1/invoices/${underLut.id}/export-details`).send({ exportPortCode: 'INNSA1', shippingBillNumber: '7654321', shippingBillDate: '2000-01-01' }), 400, 'dated before the invoice');
    const shipped = ok<Invoice>(await api.patch(`/api/v1/invoices/${underLut.id}/export-details`).send({ exportPortCode: 'innsa1', shippingBillNumber: '7654321', shippingBillDate: today }));
    expect(shipped).toMatchObject({ exportPortCode: 'INNSA1', shippingBillNumber: '7654321' });
    refused(await api.patch(`/api/v1/invoices/${toSez.id}/export-details`).send({ exportPortCode: 'INNSA1' }), 400, 'is not an export');

    // A debit note is of its invoice's kind; a credit note on the LUT export carries no tax.
    const debit = ok<Invoice>(await invoice({ customerId: abroad.id, kind: 'DEBIT_NOTE', againstInvoiceId: withTax.id, items: [shirts(1, 1000)] }));
    expect(debit).toMatchObject({ invoiceType: 'EXPORT_WITH_TAX', placeOfSupply: '96', totalIgst: '50' });
    const credit = ok<{ igstAmount: string; amount: string }>(await api.post('/api/v1/credit-notes').send({ customerId: abroad.id, invoiceId: underLut.id, creditDate: today, reason: 'Short shipped', items: [shirts(5, 2000)] }));
    expect(Number(credit.igstAmount)).toBe(0);

    // A used LUT stays.
    refused(await api.delete(`/api/v1/accounting/tax/luts/${lut.id}`), 409, 'made under it');

    // GSTR-1: exports in 6A, the SEZ supply in B2B as SEWOP, the notes on exports in CDNUR.
    type G1 = { exp: { number: string; exportType: string; portCode: string | null }[]; b2b: { number: string; invoiceType: string }[]; cdnur: { number: string; exportType: string }[] };
    const g1 = ok<G1>(await api.get('/api/v1/accounting/gst-reports/gstr1').query({ from: today, to: today }));
    expect(g1.exp.map((e) => [e.number, e.exportType, e.portCode]).sort()).toEqual(
      [
        [underLut.invoiceNumber, 'WOPAY', 'INNSA1'],
        [withTax.invoiceNumber, 'WPAY', 'INMAA1'],
      ].sort(),
    );
    expect(g1.b2b.find((i) => i.number === toSez.invoiceNumber)?.invoiceType).toBe('SEWOP');
    expect(g1.cdnur.map((n) => n.exportType).sort()).toEqual(['EXPWOP', 'EXPWP']);

    // GSTR-3B 3.1(b): 200000 + 10000 + 20000 + 1000 − 10000 (the credit note); IGST 500 + 50.
    const g3 = ok<{ outward: { zeroRated: { taxable: string; igst: string }; taxable: { taxable: string } }; interStateUnregistered: unknown[] }>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ from: today, to: today }));
    expect(g3.outward.zeroRated).toMatchObject({ taxable: '221000.00', igst: '550.00' });
    expect(g3.outward.taxable.taxable).toBe('0.00');
    expect(g3.interStateUnregistered).toEqual([]);

    // As the invoice page's form sends it: the port alone, the shipping bill left blank (''), clearing the shipping bill.
    const portOnly = ok<Invoice>(await api.patch(`/api/v1/invoices/${withTax.id}/export-details`).send({ exportCountry: 'AE', exportPortCode: 'INMUN1', shippingBillNumber: '', shippingBillDate: '' }));
    expect(portOnly).toMatchObject({ exportPortCode: 'INMUN1', shippingBillNumber: null, shippingBillDate: null });

    // An export's e-way bill (9.3b) takes the goods to the port of export: billed to "Other Country", delivered to the port.
    refused(await api.post('/api/v1/eway-bills/from-invoice').send({ invoiceId: withTax.id, vehicleNumber: 'KA01AB1234', distanceKm: 300 }), 400, "give the port's place, PIN code and state");
    const ewb = ok<{ subType: string; transactionType: string; toGstin: string | null; toStateCode: string; actualToStateCode: string; toPincode: string }>(
      await api.post('/api/v1/eway-bills/from-invoice').send({ invoiceId: withTax.id, vehicleNumber: 'KA01AB1234', distanceKm: 340, portAddress: 'Chennai Port, Rajaji Salai', portPlace: 'Chennai', portPincode: '600001', portStateCode: '33' }),
    );
    expect(ewb).toMatchObject({ subType: 'EXPORT', transactionType: 'BILL_TO_SHIP_TO', toGstin: null, toStateCode: '99', actualToStateCode: '33', toPincode: '600001' });
    // An SEZ supply's under a LUT is still made by hand (no IGST to tell it inter-state by).
    refused(await api.post('/api/v1/eway-bills/from-invoice').send({ invoiceId: toSez.id, vehicleNumber: 'KA01AB1234', distanceKm: 30 }), 400, 'a supply to an SEZ under a letter of undertaking: make its e-way bill by hand');
  });
});
