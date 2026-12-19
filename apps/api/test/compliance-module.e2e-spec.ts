import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { type EinvoiceDocumentType, RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import type { Response } from 'supertest';
import { MODULE_REGISTRY, type ModuleKey } from '../src/common/config/module-registry';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { financialYearOf } from '../src/common/utils/gst-invoice-type';
import { gstinCheckChar } from '../src/common/utils/gstin';
import type { MeConfigResponse } from '../src/modules/me-config/me-config.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { setModule } from './helpers/module-config';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Api = ReturnType<typeof authed>;
type Invoice = {
  id: string;
  invoiceNumber: string;
  invoiceType: string;
  placeOfSupply: string | null;
  lutId: string | null;
  taxAmount: string;
  totalCgst: string;
  totalSgst: string;
  totalIgst: string;
  totalValue: string;
  items: { gstRate: string; cgstAmount: string; igstAmount: string }[];
};
type Bill = { id: string; billNumber: string; taxableValue: string; totalCgst: string; totalSgst: string; totalIgst: string; tdsSectionId: string | null; tdsBase: string | null; tdsRate: string | null; tdsAmount: string };
type Overview = {
  booksSetUp: boolean;
  registrations: { id: string; gstin: string; stateCode: string; isDefault: boolean }[];
  itemTaxTemplates: { id: string; name: string }[];
  templates: unknown[];
  rules: unknown[];
};
type DocRow = { documentType: string; number: string; partyGstin: string | null; placeOfSupply: string | null; interState: boolean; taxable: string; cgst: string; sgst: string; igst: string; total: string };
type Register = { rows: DocRow[]; totals: { documents: number; taxable: string; cgst: string; sgst: string; igst: string } };
type Amounts = { taxable: string; igst: string; cgst: string; sgst: string; cess: string };
type Gstr3b = { gstin: string | null; outward: { taxable: Amounts }; itc: { importGoods: Amounts; others: Amounts } };

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;
const OWN_GSTIN = gstin('29AAACW1234K1Z');
const BUYER_GSTIN = gstin('27AAPFU0939F1Z');

/**
 * Module partition: GST and TDS have a switch of their own (`compliance`, on for everyone) instead of sharing
 * Accounting's. GST works with the books off; TDS needs both; and with Compliance off its routes refuse while
 * documents go on working out the same tax, since the switch hides pages and routes, never tax logic.
 */
describe('Compliance module (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const saved = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    // The GST portal's credentials are kept in the secret vault.
    process.env.SECRET_VAULT_KEYS = `e2e1:${randomBytes(32).toString('base64')}`;
    process.env.SECRET_VAULT_ACTIVE_KEY = 'e2e1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
    process.env.SECRET_VAULT_KEYS = saved.keys;
    process.env.SECRET_VAULT_ACTIVE_KEY = saved.active;
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  /** Refused because the company has the module switched off, saying which. */
  const refusedBy = (res: Response, module: ModuleKey) => {
    expect({ url: res.request.url.replace(/^.*\/api\/v1/, ''), status: res.status, code: res.body?.error?.code, message: res.body?.error?.message }).toEqual({
      url: res.request.url.replace(/^.*\/api\/v1/, ''),
      status: 403,
      code: 'MODULE_DISABLED',
      message: `${MODULE_REGISTRY[module].label} is not enabled for this organisation`,
    });
  };
  const configOf = async (api: Api) => ok<MeConfigResponse>(await api.get('/api/v1/me/config'));

  const customer = (ctx: WorkflowContext, name: string, data: { taxId?: string; street?: string; city?: string; postalCode?: string; state?: string; country?: string }) =>
    asSystem(() => prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `${name} ${uniqueCode('')}`, ...data } }));
  const saree = (quantity: number, unitPrice = 10000) => ({ description: 'Silk saree', quantity, unitPrice, gstRate: 5, hsnCode: '500710' });
  /** What an invoice charged, to compare documents made with Compliance on and off. */
  const taxOf = (i: Invoice) => ({
    type: i.invoiceType,
    placeOfSupply: i.placeOfSupply,
    lutId: i.lutId,
    tax: i.taxAmount,
    cgst: i.totalCgst,
    sgst: i.totalSgst,
    igst: i.totalIgst,
    total: i.totalValue,
    rates: i.items.map((line) => Number(line.gstRate)),
  });
  const tdsOf = (b: Bill) => ({ section: b.tdsSectionId, base: b.tdsBase, rate: b.tdsRate, tds: b.tdsAmount });

  /** The worker runs in the background: waits for a document's e-invoice to reach a status. */
  const einvoiceOf = async (documentType: EinvoiceDocumentType, documentId: string, status: string, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const row = await asSystem(() => prisma.einvoiceDocument.findFirst({ where: { documentType, documentId } }));
      if (row?.status === status) return row;
      if (Date.now() > deadline) throw new Error(`The e-invoice of ${documentType} ${documentId} is ${row?.status ?? 'missing'}, not ${status} (${row?.errorCode ?? ''} ${row?.errorMessage ?? ''})`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  };

  /** E-invoicing on for a GSTIN, through the test GST portal: its place of business, verified credentials, the switch. */
  const startEinvoicing = async (api: Api, registrationId: string) => {
    const portal = `/api/v1/accounting/gst-portal/registrations/${registrationId}`;
    ok(await api.patch(`/api/v1/accounting/tax/registrations/${registrationId}`).send({ legalName: 'Welsolved Retail Pvt Ltd', tradeName: 'Welsolved', address: '12 MG Road', location: 'Bengaluru', pincode: '560001' }));
    ok(await api.put(`${portal}/credentials`).send({ provider: 'MOCK', username: 'welsolved_api', password: `mock-${randomBytes(6).toString('hex')}` }));
    ok(await api.post(`${portal}/verify`));
    expect(ok<{ einvoiceEnabled: boolean; missing: string[] }>(await api.patch(`${portal}/einvoicing`).send({ enabled: true }))).toMatchObject({ einvoiceEnabled: true, missing: [] });
  };

  /** HSN 7113 (jewellery) at 3%, and a product under it whose own rate (0%) loses to the code's. */
  const goldUnderHsnRate = async (api: Api, ctx: WorkflowContext, overview: Overview) => {
    ok(await api.post('/api/v1/accounting/tax/hsn-codes').send({ code: '7113', description: 'Jewellery', itemTaxTemplateId: overview.itemTaxTemplates.find((t) => t.name === 'GST 3%')!.id }));
    return ok<{ id: string }>(
      await api.post('/api/v1/products').send({ productCode: uniqueCode('P'), description: 'Gold chain', uom: 'NOS', category: 'e2e', purchasePrice: 4800, sellingPrice: 6000, hsnCode: '71131910', gstRate: 0, plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }] }),
    ).id;
  };

  it('runs GST with the books off: set-up, documents, registers, returns, imports and e-invoices; TDS waits for the books', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const [y, m, d] = today.split('-');
    const portalDate = `${d}-${m}-${y}`;
    const month = today.slice(0, 7);
    const invoice = (body: object) => api.post('/api/v1/invoices').send({ shopId: ctx.shopId, invoiceDate: today, ...body });

    // Accounting switched off; Compliance is on, as for every workspace.
    await setModule(app, ctx, 'accounting', false);
    const config = await configOf(api);
    expect(config.modules.accounting).toMatchObject({ usable: false, blockedBy: 'config' });
    expect(config.modules.compliance).toMatchObject({ app: 'compliance', usable: true, blockedBy: null });
    expect(config.apps.find((a) => a.id === 'compliance')).toMatchObject({ usable: true });
    expect(await asSystem(() => prisma.accountingSettings.count({ where: { companyId: ctx.companyId } }))).toBe(0);

    // GST set-up from the shop's GSTIN: its registration, the notified rates and the two categories. Tax templates and
    // rules point at ledger accounts, so they wait for the books.
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: OWN_GSTIN } }));
    const seeded = ok<Record<string, number | boolean>>(await api.post('/api/v1/accounting/tax/seed-defaults').send({}));
    expect(seeded).toMatchObject({ booksSetUp: false, registrations: 1, shopsLinked: 1, categories: 2, templates: 0, rules: 0 });
    expect(seeded.rates).toBeGreaterThan(0);
    const overview = ok<Overview>(await api.get('/api/v1/accounting/tax'));
    expect(overview).toMatchObject({ booksSetUp: false, registrations: [{ gstin: OWN_GSTIN, stateCode: '29', isDefault: true }], templates: [], rules: [] });
    // Again: nothing more to add, and still no templates.
    expect(ok<Record<string, number | boolean>>(await api.post('/api/v1/accounting/tax/seed-defaults').send({}))).toMatchObject({ booksSetUp: false, registrations: 0, rates: 0, categories: 0, templates: 0, rules: 0 });
    const gold = await goldUnderHsnRate(api, ctx, overview);
    await startEinvoicing(api, overview.registrations[0].id);
    // The Compliance home says where things are fixed: GST set-up for the GSTIN, the business profile for the PAN.
    expect(ok<{ einvoicingAvailable: boolean; booksAvailable: boolean }>(await api.get('/api/v1/compliance/tax-identity'))).toMatchObject({ einvoicingAvailable: true, booksAvailable: false });

    // Sales: a B2B invoice to Maharashtra (IGST, and an e-invoice), one over the counter, and jewellery at its HSN rate.
    const pune = await customer(ctx, 'Pune Mart', { taxId: BUYER_GSTIN, street: '9 FC Road', city: 'Pune', postalCode: '411004', state: 'Maharashtra' });
    const walkIn = await customer(ctx, 'Walk-in', { state: 'Karnataka' });
    const b2b = ok<Invoice>(await invoice({ customerId: pune.id, items: [saree(2)] }));
    expect(taxOf(b2b)).toMatchObject({ placeOfSupply: '27', igst: '1000', cgst: '0', total: '21000' });
    const b2c = ok<Invoice>(await invoice({ customerId: walkIn.id, items: [saree(1)] }));
    expect(taxOf(b2c)).toMatchObject({ placeOfSupply: '29', igst: '0', cgst: '250', sgst: '250', total: '10500' });
    const jewellery = ok<Invoice>(await invoice({ customerId: walkIn.id, items: [{ productId: gold, quantity: 10 }] }));
    expect(taxOf(jewellery)).toMatchObject({ rates: [3], cgst: '900', sgst: '900', total: '61800' });

    await settleRelay(app, ctx.companyId);
    const einvoice = await einvoiceOf('INVOICE', b2b.id, 'GENERATED');
    expect(einvoice).toMatchObject({ provider: 'MOCK', errorCode: null });
    expect(einvoice.irn).toMatch(/^[0-9a-f]{64}$/);
    expect(ok<{ id: string }[]>(await api.get('/api/v1/accounting/einvoices').query({ status: 'GENERATED' })).map((e) => e.id)).toContain(einvoice.id);
    expect(ok<{ einvoices: { pending: number; failed: number } | null }>(await api.get('/api/v1/compliance/summary')).einvoices).toEqual({ pending: 0, failed: 0 });

    // The registers and GSTR-1 read the documents, not the ledger.
    const sales = ok<Register>(await api.get('/api/v1/accounting/gst-reports/sales-register'));
    const sale = new Map(sales.rows.map((r) => [r.number, r]));
    expect(sale.get(b2b.invoiceNumber)).toMatchObject({ documentType: 'INVOICE', partyGstin: BUYER_GSTIN, placeOfSupply: '27', interState: true, taxable: '20000.00', igst: '1000.00', total: '21000.00' });
    expect(sale.get(b2c.invoiceNumber)).toMatchObject({ partyGstin: null, placeOfSupply: '29', interState: false, taxable: '10000.00', cgst: '250.00', sgst: '250.00' });
    expect(sale.get(jewellery.invoiceNumber)).toMatchObject({ taxable: '60000.00', cgst: '900.00', sgst: '900.00' });
    expect(sales.totals).toMatchObject({ documents: 3, taxable: '90000.00', cgst: '1150.00', sgst: '1150.00', igst: '1000.00' });
    const hsn = ok<{ rows: { b2b?: boolean; hsn: string; rate: string; taxable: string; igst: string; cgst: string }[] }>(await api.get('/api/v1/accounting/gst-reports/hsn-summary'));
    expect(hsn.rows.find((r) => r.b2b === true && r.hsn === '500710')).toMatchObject({ rate: '5', taxable: '20000.00', igst: '1000.00' });
    expect(hsn.rows.find((r) => r.b2b === false && r.hsn.startsWith('7113'))).toMatchObject({ rate: '3', taxable: '60000.00', cgst: '900.00' });
    const g1 = ok<{ gstin: string | null; b2b: { number: string }[]; b2cs: { taxable: string }[] }>(await api.get('/api/v1/accounting/gst-reports/gstr1'));
    expect(g1.gstin).toBe(OWN_GSTIN);
    expect(g1.b2b.map((e) => e.number)).toEqual([b2b.invoiceNumber]);
    expect(g1.b2cs.reduce((sum, r) => sum + Number(r.taxable), 0)).toBe(70000);
    expect((await api.get('/api/v1/accounting/gst-reports/gstr1/json').query({ month })).status).toBe(200);

    // Purchases: a registered supplier's bill, and a bill of entry, which has no voucher to post without the books.
    const mysoreGstin = gstin('29AAFCM4321P1Z');
    const mysore = await asSystem(() => prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Mysore Mills ${uniqueCode('')}`, taxId: mysoreGstin } }));
    const bill = ok<Bill>(
      await api.post('/api/v1/supplier-bills').send({ supplierId: mysore.id, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: 'MM/101', items: [{ description: 'Packing material', hsnCode: '4819', quantity: 10, unitCost: 1000, gstRate: 18 }] }),
    );
    expect(bill).toMatchObject({ taxableValue: '10000', totalCgst: '900', totalSgst: '900', tdsSectionId: null, tdsAmount: '0' });
    const boe = ok<{ id: string; status: string; customsDuty: string; igst: string; vouchers: unknown[] }>(
      await api.post('/api/v1/accounting/bills-of-entry').send({ shopId: ctx.shopId, number: '4567890', date: today, portCode: 'INMAA1', lines: [{ description: 'Spindles', hsnCode: '84483310', quantity: 100, assessableValue: 250000, customsDuty: 27500, gstRate: 5 }] }),
    );
    expect(boe).toMatchObject({ status: 'POSTED', customsDuty: '27500', igst: '13875', vouchers: [] });
    expect(ok<{ id: string }[]>(await api.get('/api/v1/accounting/bills-of-entry').query({ status: 'POSTED' })).map((b) => b.id)).toEqual([boe.id]);

    // GSTR-2B for the month matches both.
    const file = Buffer.from(
      JSON.stringify({
        chksum: 'test',
        data: {
          gstin: OWN_GSTIN,
          rtnprd: `${m}${y}`,
          gendt: portalDate,
          docdata: {
            b2b: [{ ctin: mysoreGstin, trdnm: 'Mysore Mills', supfildt: portalDate, supprd: `${m}${y}`, inv: [{ inum: 'MM/101', typ: 'R', dt: portalDate, val: 11800, pos: '29', rev: 'N', itcavl: 'Y', txval: 10000, igst: 0, cgst: 900, sgst: 900, cess: 0 }] }],
            impg: [{ refdt: portalDate, portcode: 'INMAA1', boenum: '4567890', boedt: portalDate, isamd: 'N', txval: 277500, igst: 13875, cess: 0 }],
          },
        },
      }),
    );
    const uploaded = ok<{ id: string; documents: number; matched: number }>(await api.post('/api/v1/accounting/gstr2b').attach('files', file, 'gstr2b.json'));
    expect(uploaded).toMatchObject({ documents: 2, matched: 2 });
    const matched = ok<{ documents: { number: string; status: string; book: { id: string } | null }[] }>(await api.get(`/api/v1/accounting/gstr2b/${uploaded.id}`));
    expect(matched.documents.map((x) => [x.number, x.status, x.book?.id]).sort()).toEqual([['4567890', 'MATCHED', boe.id], ['MM/101', 'MATCHED', bill.id]].sort());

    // GSTR-3B: outward supplies, the credit on the bill and on the import.
    const g3 = ok<Gstr3b>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ itc: 'books' }));
    expect(g3.gstin).toBe(OWN_GSTIN);
    expect(g3.outward.taxable).toMatchObject({ taxable: '90000.00', igst: '1000.00', cgst: '1150.00', sgst: '1150.00' });
    expect(g3.itc.importGoods).toMatchObject({ igst: '13875.00' });
    expect(g3.itc.others).toMatchObject({ cgst: '900.00', sgst: '900.00' });
    expect((await api.get('/api/v1/accounting/gst-reports/gstr3b/json').query({ month })).status).toBe(200);
    expect(ok<unknown>(await api.get('/api/v1/accounting/gst-reports/gstr3b/filings'))).toBeDefined();

    // A letter of undertaking, and an export under it.
    const fy = financialYearOf(new Date(`${today}T00:00:00Z`));
    const lut = ok<{ id: string }>(await api.post('/api/v1/accounting/tax/luts').send({ gstin: OWN_GSTIN, financialYear: fy, referenceNumber: 'AD290426000123X' }));
    const dubai = await customer(ctx, 'Dubai Imports', { country: 'United Arab Emirates' });
    const exported = ok<Invoice>(await invoice({ customerId: dubai.id, invoiceType: 'EXPORT_UNDER_LUT', exportCountry: 'AE', items: [saree(10)] }));
    expect(taxOf(exported)).toMatchObject({ type: 'EXPORT_UNDER_LUT', placeOfSupply: '96', lutId: lut.id, tax: '0', total: '100000' });

    // TDS reads the books: every TDS route says Accounting is not enabled, the two lookups of document forms included.
    for (const path of ['', '/report', '/challans', '/challans/deductions', '/26q']) refusedBy(await api.get(`/api/v1/accounting/tds${path}`), 'accounting');
    refusedBy(await api.post('/api/v1/accounting/tds/preview').send({}), 'accounting');
    refusedBy(await api.post('/api/v1/accounting/tds/seed-defaults').send({}), 'accounting');
    // And the books themselves stay shut.
    refusedBy(await api.get('/api/v1/accounting/accounts'), 'accounting');
  });

  it('keeps TDS where the books are on; with Compliance off its routes refuse and documents carry the same tax', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const invoice = (body: object) => api.post('/api/v1/invoices').send({ shopId: ctx.shopId, invoiceDate: today, ...body });

    // Books set-up starts the GST masters from the shop's GSTIN, templates and rules included.
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: OWN_GSTIN } }));
    const { accounts } = await activateBooks(app, ctx);
    const overview = ok<Overview>(await api.get('/api/v1/accounting/tax'));
    expect(overview).toMatchObject({ booksSetUp: true, registrations: [{ gstin: OWN_GSTIN }] });
    expect(overview.templates.length).toBeGreaterThan(0);
    expect(overview.rules.length).toBeGreaterThan(0);
    expect(ok<{ booksAvailable: boolean }>(await api.get('/api/v1/compliance/tax-identity'))).toMatchObject({ einvoicingAvailable: true, booksAvailable: true });

    // With both on, TDS works: a consultant without a PAN under 194J(b), at the no-PAN 20%.
    const { sections } = ok<{ sections: { id: string; code: string }[] }>(await api.get('/api/v1/accounting/tds'));
    const professionals = sections.find((s) => s.code === '194J(b)')!;
    const consultant = await asSystem(() =>
      prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Consultant ${uniqueCode('')}`, tdsSectionId: professionals.id } }),
    );
    const fees = () =>
      api.post('/api/v1/supplier-bills').send({ supplierId: consultant.id, shopId: ctx.shopId, billDate: today, items: [{ description: 'Design fees', accountId: accounts.repairs_maintenance, quantity: 1, unitCost: 60000, gstRate: 18 }] });
    for (const path of ['/report', '/challans']) ok(await api.get(`/api/v1/accounting/tds${path}`));

    const gold = await goldUnderHsnRate(api, ctx, overview);
    await startEinvoicing(api, overview.registrations[0].id);
    const fy = financialYearOf(new Date(`${today}T00:00:00Z`));
    const lut = ok<{ id: string }>(await api.post('/api/v1/accounting/tax/luts').send({ gstin: OWN_GSTIN, financialYear: fy, referenceNumber: 'AD290426000123X' }));
    const pune = await customer(ctx, 'Pune Mart', { taxId: BUYER_GSTIN, street: '9 FC Road', city: 'Pune', postalCode: '411004', state: 'Maharashtra' });
    const walkIn = await customer(ctx, 'Walk-in', { state: 'Karnataka' });
    const dubai = await customer(ctx, 'Dubai Imports', { country: 'United Arab Emirates' });

    // The same four documents, made once with Compliance on and once with it off.
    const documents = async () => ({
      b2b: ok<Invoice>(await invoice({ customerId: pune.id, items: [saree(2)] })),
      jewellery: ok<Invoice>(await invoice({ customerId: walkIn.id, items: [{ productId: gold, quantity: 10 }] })),
      exported: ok<Invoice>(await invoice({ customerId: dubai.id, invoiceType: 'EXPORT_UNDER_LUT', exportCountry: 'AE', items: [saree(10)] })),
      fee: ok<Bill>(await fees()),
    });
    const before = await documents();
    expect(taxOf(before.b2b)).toMatchObject({ placeOfSupply: '27', igst: '1000', total: '21000' });
    expect(taxOf(before.jewellery)).toMatchObject({ rates: [3], cgst: '900', sgst: '900' });
    expect(taxOf(before.exported)).toMatchObject({ type: 'EXPORT_UNDER_LUT', lutId: lut.id, tax: '0' });
    expect(tdsOf(before.fee)).toEqual({ section: professionals.id, base: '60000', rate: '20', tds: '12000' });
    await settleRelay(app, ctx.companyId);
    await einvoiceOf('INVOICE', before.b2b.id, 'GENERATED');

    // Compliance switched off in the company's configuration.
    await setModule(app, ctx, 'compliance', false);
    const config = await configOf(api);
    expect(config.modules.compliance).toMatchObject({ usable: false, blockedBy: 'config' });
    expect(config.modules.accounting).toMatchObject({ usable: true });
    // E-way bills are still on, so the Compliance app still opens.
    expect(config.apps.find((a) => a.id === 'compliance')).toMatchObject({ usable: true });

    // Every GST and TDS route refuses, naming the module; writes before their body is read.
    const closed = [
      '/accounting/tax',
      '/accounting/tax/luts',
      '/accounting/gst-reports/sales-register',
      '/accounting/gst-reports/purchase-register',
      '/accounting/gst-reports/hsn-summary',
      '/accounting/gst-reports/gstr1',
      '/accounting/gst-reports/gstr3b',
      '/accounting/gst-reports/gstr3b/filings',
      '/accounting/gstr2b',
      '/accounting/bills-of-entry',
      '/accounting/gst-portal',
      '/accounting/gst-portal/party-gstins',
      '/accounting/gst-portal/usage',
      '/accounting/einvoices',
      '/accounting/tds/report',
      '/accounting/tds/challans',
      '/accounting/tds/challans/deductions',
      '/accounting/tds/26q',
    ];
    for (const path of closed) refusedBy(await api.get(`/api/v1${path}`), 'compliance');
    for (const path of ['/accounting/tax/seed-defaults', '/accounting/tax/registrations', '/accounting/tax/luts', '/accounting/bills-of-entry', '/accounting/tds/sections', '/accounting/tds/challans', '/accounting/einvoices/generate']) {
      refusedBy(await api.post(`/api/v1${path}`).send({}), 'compliance');
    }
    // The Compliance home still answers (e-way bills), without the e-invoice counts.
    expect(ok<{ ewayBills: unknown; einvoices: unknown }>(await api.get('/api/v1/compliance/summary'))).toMatchObject({ einvoices: null });
    expect(ok<{ einvoicingAvailable: boolean }>(await api.get('/api/v1/compliance/tax-identity'))).toMatchObject({ einvoicingAvailable: false, booksAvailable: true });
    // The books are untouched.
    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);

    // What bill and payment forms ask about TDS follows the books alone, so the form shows what the server deducts.
    expect(ok<{ sections: { id: string }[] }>(await api.get('/api/v1/accounting/tds')).sections.map((s) => s.id)).toContain(professionals.id);
    expect(ok<{ sectionCode: string; rate: string; amount: string }>(await api.post('/api/v1/accounting/tds/preview').send({ supplierId: consultant.id, base: 60000, kind: 'bill' }))).toMatchObject({
      sectionCode: '194J(b)',
      rate: '20',
      amount: '12000.00',
    });

    // Documents work out the same GST, the same LUT and the same TDS, and a B2B invoice still gets its e-invoice.
    const after = await documents();
    expect(taxOf(after.b2b)).toEqual(taxOf(before.b2b));
    expect(taxOf(after.jewellery)).toEqual(taxOf(before.jewellery));
    expect(taxOf(after.exported)).toEqual(taxOf(before.exported));
    expect(tdsOf(after.fee)).toEqual(tdsOf(before.fee));
    await settleRelay(app, ctx.companyId);
    expect((await einvoiceOf('INVOICE', after.b2b.id, 'GENERATED')).irn).toMatch(/^[0-9a-f]{64}$/);

    // Switched back on, nothing made meanwhile is missing from the registers.
    await setModule(app, ctx, 'compliance', true);
    const sales = ok<Register>(await api.get('/api/v1/accounting/gst-reports/sales-register'));
    expect(sales.rows.map((r) => r.number)).toEqual(expect.arrayContaining([before.b2b.invoiceNumber, after.b2b.invoiceNumber, after.jewellery.invoiceNumber, after.exported.invoiceNumber]));
    expect(sales.totals.documents).toBe(6);
    expect(ok<{ id: string }[]>(await api.get('/api/v1/accounting/einvoices').query({ status: 'GENERATED' })).length).toBeGreaterThanOrEqual(2);
  });

  it('opens GST to a role with the Compliance permissions alone, and keeps it for role lists and API keys saved without them', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await activateBooks(app, ctx);
    await setModule(app, ctx, 'api-access', true);

    // Two roles' lists saved the way the roles screen saves them: a tax consultant with the Compliance permissions and
    // nothing of Accounting, and a list as an installed app of before the partition writes it, Accounting names only.
    const listOf = async (role: RoleName) => {
      const row = await asSystem(() => prisma.role.findFirstOrThrow({ where: { name: role } }));
      return (Array.isArray(row.permissions) ? (row.permissions as string[]) : []).filter((p) => !p.startsWith('accounting:') && !p.startsWith('compliance:'));
    };
    const consultantList = [...(await listOf(RoleName.SALES)), 'compliance:read', 'compliance:report', 'compliance:write'];
    const oldList = [...(await listOf(RoleName.PURCHASE_MANAGER)), 'accounting:read', 'accounting:report', 'accounting:tax'];
    ok(await api.patch('/api/v1/users/roles/SALES/permissions').send({ permissions: consultantList }));
    const savedOld = ok<{ permissions: string[] }>(await api.patch('/api/v1/users/roles/PURCHASE_MANAGER/permissions').send({ permissions: oldList }));
    // What is stored is the list as sent; what the role holds includes the Compliance twins.
    expect(savedOld.permissions).toEqual(expect.arrayContaining(['compliance:read', 'compliance:report', 'compliance:write']));
    const roles = ok<{ name: string; permissions: string[] }[]>(await api.get('/api/v1/users/roles/list'));
    expect(roles.find((r) => r.name === 'PURCHASE_MANAGER')!.permissions).toEqual(expect.arrayContaining(['accounting:tax', 'compliance:write']));
    expect(roles.find((r) => r.name === 'SALES')!.permissions).not.toEqual(expect.arrayContaining(['accounting:read']));

    const password = `E2e-${randomBytes(9).toString('base64url')}@1a`;
    const member = async (role: RoleName) => {
      const email = `${role.toLowerCase()}-${uniqueCode('u').toLowerCase()}@e2e.local`;
      await asSystem(async () => {
        const row = await prisma.role.findFirstOrThrow({ where: { name: role } });
        await prisma.user.create({ data: { name: `${role} of the partition`, email, passwordHash: await bcrypt.hash(password, 4), roleId: row.id, shopId: ctx.shopId, isActive: true } });
      });
      return authed(app, (await login(app, email, password)).accessToken);
    };
    const consultant = await member(RoleName.SALES);
    const oldRole = await member(RoleName.PURCHASE_MANAGER);

    // The consultant: GST and TDS, reading, reporting and changing; the books refuse (a permission, not the switch).
    ok(await consultant.get('/api/v1/accounting/tax'));
    ok(await consultant.get('/api/v1/accounting/gst-reports/sales-register'));
    ok(await consultant.post('/api/v1/accounting/tax/hsn-codes').send({ code: '7113', description: 'Jewellery' }));
    ok(await consultant.get('/api/v1/accounting/tds'));
    ok(await consultant.get('/api/v1/accounting/tds/report'));
    for (const path of ['/accounting/accounts', '/accounting/reports/trial-balance']) {
      const res = await consultant.get(`/api/v1${path}`);
      expect({ path, status: res.status, switchedOff: JSON.stringify(res.body).includes('MODULE_DISABLED') }).toEqual({ path, status: 403, switchedOff: false });
    }
    const consultantConfig = await configOf(consultant);
    expect(consultantConfig.modules.compliance).toMatchObject({ usable: true });
    expect(consultantConfig.modules.accounting).toMatchObject({ usable: false, blockedBy: 'permission' });

    // The list saved without the Compliance names still opens GST, as it did before the partition.
    ok(await oldRole.get('/api/v1/accounting/tax'));
    ok(await oldRole.get('/api/v1/accounting/gst-reports/sales-register'));
    ok(await oldRole.post('/api/v1/accounting/tax/hsn-codes').send({ code: '7114', description: 'Goldsmiths wares' }));
    ok(await oldRole.get('/api/v1/accounting/tds/report'));
    expect((await configOf(oldRole)).modules.compliance).toMatchObject({ usable: true });

    // An API key made with the Accounting report permission reads the GST registers; one with neither is refused.
    const withKey = (key: string) => request(app.getHttpServer()).get('/api/v1/accounting/gst-reports/sales-register').set('X-Api-Key', key);
    const oldKey = ok<{ id: string; key: string }>(await api.post('/api/v1/api-access/keys').send({ name: 'GST registers export', permissions: ['accounting:report'] }));
    expect(await asSystem(() => prisma.apiKey.findUniqueOrThrow({ where: { id: oldKey.id }, select: { permissions: true } }))).toEqual({ permissions: ['accounting:report'] });
    expect((await withKey(oldKey.key)).status).toBe(200);
    const newKey = ok<{ key: string }>(await api.post('/api/v1/api-access/keys').send({ name: 'GST registers export 2', permissions: ['compliance:report'] }));
    expect((await withKey(newKey.key)).status).toBe(200);
    const otherKey = ok<{ key: string }>(await api.post('/api/v1/api-access/keys').send({ name: 'Catalogue sync', permissions: ['product:read'] }));
    expect((await withKey(otherKey.key)).status).toBe(403);
  });
});
