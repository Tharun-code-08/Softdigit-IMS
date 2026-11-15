import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Invoice = { id: string; invoiceNumber: string };
type Item = { rate: string; taxable: string; igst: string; cgst: string };
type Entry = { number: string; value: string; placeOfSupply: string | null; partyGstin: string | null; items: Item[]; noteType?: string; against?: string | null };
type Gstr1 = {
  period: { from: string; to: string };
  gstin: string | null;
  b2b: Entry[];
  b2cl: Entry[];
  b2cs: { supplyType: string; placeOfSupply: string | null; rate: string; taxable: string; igst: string; cgst: string }[];
  cdnr: Entry[];
  cdnur: Entry[];
  nil: { supplyType: string; nilRated: string }[];
  hsn: { b2b: { hsn: string }[]; b2c: { hsn: string }[] };
  documents: { kind: string; total: number; cancelled: number; issued: number }[];
  summary: { section: string; documents: number; taxable: string }[];
  warnings: string[];
};

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * GSTR-1 (accounting roadmap slice 4.4b): a month's sales sorted into B2B, B2CL (inter-state B2C above ₹1 lakh), B2CS,
 * credit notes to registered (CDNR) and unregistered (CDNUR) buyers, nil-rated supplies, the HSN summary split B2B and
 * B2C, and the documents issued with the cancelled one counted; and the same in the GST portal's JSON.
 */
describe('GSTR-1 (e2e)', () => {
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

  it('sorts a month of sales into the GSTR-1 tables and writes its JSON', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);

    const ownGstin = gstin('29AAACW1234K1Z');
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: ownGstin } }));
    const newCustomer = (name: string, data: { taxId?: string; state?: string }) =>
      asSystem(() => prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `${name} ${uniqueCode('')}`, ...data } }));
    const buyerGstin = gstin('29AABCT1332L1Z');
    const registered = await newCustomer('Bengaluru Traders', { taxId: buyerGstin });
    const chennai = await newCustomer('Chennai Buyer', { state: 'Tamil Nadu' });
    const local = await newCustomer('Walk-in', { state: 'Karnataka' });
    const invoice = (customerId: string, items: object[]) => api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId, invoiceDate: today, items });
    const silk = (quantity: number, unitPrice: number) => ({ description: 'Silk saree', quantity, unitPrice, gstRate: 5, hsnCode: '5007' });
    const rice = { description: 'Rice', quantity: 10, unitPrice: 50, gstRate: 0, hsnCode: '1006' };

    const b2b = ok<Invoice>(await invoice(registered.id, [silk(2, 10000), rice]));
    const large = ok<Invoice>(await invoice(chennai.id, [silk(2, 60000)]));
    const small = ok<Invoice>(await invoice(chennai.id, [silk(1, 10000)]));
    ok<Invoice>(await invoice(local.id, [silk(1, 4000)]));
    const cancelled = ok<Invoice>(await invoice(local.id, [silk(1, 1000)]));
    ok(await api.post(`/api/v1/invoices/${cancelled.id}/void`).send({ reason: 'Raised twice' }));
    const cdnr = ok<{ creditNumber: string }>(await api.post('/api/v1/credit-notes').send({ customerId: registered.id, invoiceId: b2b.id, creditDate: today, reason: 'One returned', items: [silk(1, 2000)] }));
    const cdnur = ok<{ creditNumber: string }>(await api.post('/api/v1/credit-notes').send({ customerId: chennai.id, invoiceId: large.id, creditDate: today, reason: 'Price agreed lower', items: [silk(1, 5000)] }));

    const report = ok<Gstr1>(await api.get('/api/v1/accounting/gst-reports/gstr1'));
    expect(report.gstin).toBe(ownGstin);
    // B2B: the registered buyer's invoice, with only its 5% saree (the rice is nil-rated).
    expect(report.b2b).toEqual([expect.objectContaining({ number: b2b.invoiceNumber, partyGstin: buyerGstin, value: '21500.00', items: [expect.objectContaining({ rate: '5', taxable: '20000.00', cgst: '500.00' })] })]);
    // B2CL: the large inter-state invoice to an unregistered buyer, on its own.
    expect(report.b2cl).toEqual([expect.objectContaining({ number: large.invoiceNumber, placeOfSupply: '33', value: '126000.00' })]);
    // B2CS: the small inter-state sale, and the walk-in sale in Karnataka.
    expect(report.b2cs.map((r) => [r.supplyType, r.placeOfSupply, r.rate, r.taxable])).toEqual([
      ['INTER', '33', '5', '10000.00'],
      ['INTRA', '29', '5', '4000.00'],
    ]);
    expect(small.invoiceNumber).toBeTruthy();
    expect(report.cdnr).toEqual([expect.objectContaining({ noteType: 'C', number: cdnr.creditNumber, against: b2b.invoiceNumber })]);
    expect(report.cdnur).toEqual([expect.objectContaining({ noteType: 'C', number: cdnur.creditNumber, against: large.invoiceNumber })]);
    expect(report.nil).toEqual([{ supplyType: 'INTRAB2B', nilRated: '500.00' }]);
    expect(report.hsn.b2b.map((r) => r.hsn).sort()).toEqual(['1006', '5007']);
    expect(report.hsn.b2c.map((r) => r.hsn)).toEqual(['5007']);
    // Table 13: five invoices numbered, one cancelled; two credit notes.
    expect(report.documents.filter((d) => d.kind === 'INVOICE').reduce((s, d) => [s[0] + d.total, s[1] + d.cancelled], [0, 0])).toEqual([5, 1]);
    expect(report.documents.filter((d) => d.kind === 'CREDIT_NOTE').reduce((s, d) => s + d.total, 0)).toBe(2);
    expect(report.summary.map((s) => s.section)).toEqual(['B2B', 'B2CL', 'B2CS', 'CDNR', 'CDNUR', 'NIL']);

    // The month in the GST portal's JSON.
    const month = today.slice(0, 7);
    const file = await api.get('/api/v1/accounting/gst-reports/gstr1/json').query({ month });
    expect(file.status).toBe(200);
    expect(String(file.headers['content-disposition'])).toContain(`GSTR1_${ownGstin}_${month.slice(5, 7)}${month.slice(0, 4)}.json`);
    const json = JSON.parse(file.text) as Record<string, unknown>;
    expect(json).toMatchObject({ gstin: ownGstin, fp: `${month.slice(5, 7)}${month.slice(0, 4)}` });
    expect(Object.keys(json)).toEqual(['gstin', 'fp', 'b2b', 'b2cl', 'b2cs', 'cdnr', 'cdnur', 'nil', 'hsn', 'doc_issue']);
    expect((json.b2b as { ctin: string }[])[0].ctin).toBe(buyerGstin);
    expect((json.b2cl as { pos: string }[])[0].pos).toBe('33');
    expect((json.cdnur as { typ: string; ntty: string }[])[0]).toMatchObject({ typ: 'B2CL', ntty: 'C' });
    const invoicesIssued = (json.doc_issue as { doc_det: { doc_num: number; docs: { totnum: number; cancel: number }[] }[] }).doc_det.find((d) => d.doc_num === 1)!;
    expect(invoicesIssued.docs.reduce((s, d) => [s[0] + d.totnum, s[1] + d.cancel], [0, 0])).toEqual([5, 1]);
    expect((await api.get('/api/v1/accounting/gst-reports/gstr1/json').query({ month: '2026-13' })).status).toBe(400);
  });
});
