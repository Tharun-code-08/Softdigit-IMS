import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Bill = { id: string; billNumber: string; isImport: boolean; reverseCharge: boolean; totalIgst: string; totalValue: string; tdsAmount: string; tdsSectionId: string | null };
type Amounts = { taxable: string; igst: string; cgst: string; sgst: string; cess: string };
type Gstr3b = { outward: { reverseCharge: Amounts }; itc: { importGoods: Amounts; importServices: Amounts; reverseCharge: Amounts; reversedRules: Amounts; available: Amounts }; inwardExempt: { interState: string; intraState: string } };
type BillOfEntry = { id: string; number: string; portCode: string; supplierBillId: string | null; customsDuty: string; igst: string; totalAmount: string; status: string; vouchers: { sourceEvent: string }[] };
type Gstr2bRow = { id: string; number: string; documentType: string; supplierGstin: string | null; portCode: string | null; status: string; matchedBy: string | null; book: { id: string; kind: string } | null; differences: { field: string }[]; note: string | null };
type Gstr2bReconciliation = { import: { documentCount: number; skipped: Record<string, number> }; documents: Gstr2bRow[]; missingIn2b: { id: string; kind: string; portCode: string | null }[] };
const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * Imports (accounting roadmap 2, slice 9.4): a bill from a supplier outside India is an import; its goods carry no GST,
 * and the IGST and customs duty paid on them are recorded on a bill of entry (posted, voidable), which is GSTR-3B
 * 4(A)(1); services from abroad under reverse charge are an import of services, 4(A)(2) and 3.1(d).
 */
describe('Imports (e2e)', () => {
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
    expect({ status: res.status, body: JSON.stringify(res.body).includes(text) ? text : res.body }).toEqual({ status, body: text });
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('records a bill of entry for imported goods and an import of services, and reports them in GSTR-3B', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    // Before the books start: a bill in rupees with GST, made an import afterwards, as the slice 9.4 migration made every
    // foreign-currency bill (some of which carried IGST then).
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: gstin('29AAACW1234K1Z') } }));
    const local = await asSystem(() => prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Mysore Mills ${uniqueCode('')}`, taxId: gstin('29AAFCM4321P1Z') } }));
    const legacy = ok<Bill>(await api.post('/api/v1/supplier-bills').send({ supplierId: local.id, shopId: ctx.shopId, billDate: today, items: [{ description: 'Loom parts', hsnCode: '84485900', quantity: 10, unitCost: 1000, gstRate: 18 }] }));
    await asSystem(() => prisma.supplierBillHeader.update({ where: { id: legacy.id }, data: { isImport: true } }));
    const { accounts } = await activateBooks(app, ctx);
    // A chart seeded from the India template has the customs accounts.
    expect(accounts.customs_duty).toBeDefined();
    expect(accounts.customs_duty_payable).toBeDefined();
    const supplier = await asSystem(() =>
      prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('IMP'), supplierName: `Shenzhen Spindles ${uniqueCode('')}`, country: 'China' } }),
    );
    const bill = (body: Record<string, unknown>) => api.post('/api/v1/supplier-bills').send({ supplierId: supplier.id, shopId: ctx.shopId, billDate: today, ...body });

    // Goods from abroad, billed in dollars: an import, and no GST on the bill (the IGST is paid at customs).
    const spindles = { description: 'Spindles', accountId: accounts.repairs_maintenance, quantity: 100, unitCost: 30 };
    refused(await bill({ currency: 'USD', exchangeRate: 84, items: [{ ...spindles, gstRate: 18 }] }), 400, 'a supplier outside India charges no GST');
    const goods = ok<Bill>(await bill({ currency: 'USD', exchangeRate: 84, items: [{ ...spindles, hsnCode: '84483310' }] }));
    expect(goods).toMatchObject({ isImport: true, reverseCharge: false, totalIgst: '0' });

    // The bill of entry starts from the bill: its lines in rupees.
    const draft = ok<{ supplierBill: { id: string }; lines: { hsnCode: string | null; assessableValue: string }[] }>(await api.get(`/api/v1/accounting/bills-of-entry/from-bill/${goods.id}`));
    expect(draft).toMatchObject({ supplierBill: { id: goods.id }, lines: [{ hsnCode: '84483310', assessableValue: '252000.00' }] });

    const boeBody = {
      shopId: ctx.shopId,
      number: '4567890',
      date: today,
      portCode: 'inmaa1',
      supplierBillId: goods.id,
      lines: [
        // Basic customs duty 10% and the 10% surcharge on it; IGST 5% on 2,77,500.
        { description: 'Spindles', hsnCode: '84483310', quantity: 100, assessableValue: 250000, customsDuty: 27500, gstRate: 5 },
        { description: 'Staff uniforms', hsnCode: '62052000', assessableValue: 1000, customsDuty: 200, gstRate: 12, itcEligible: false },
      ],
    };
    refused(await api.post('/api/v1/accounting/bills-of-entry').send({ ...boeBody, number: 'BE/45' }), 400, 'is not a bill of entry number');
    refused(await api.post('/api/v1/accounting/bills-of-entry').send({ ...boeBody, lines: [{ ...boeBody.lines[0], igst: 13900 }] }), 400, 'IGST 13900.00 is not 5%');
    const boe = ok<BillOfEntry>(await api.post('/api/v1/accounting/bills-of-entry').send(boeBody));
    expect(boe).toMatchObject({ number: '4567890', portCode: 'INMAA1', supplierBillId: goods.id, customsDuty: '27700', igst: '14019', totalAmount: '41719', status: 'POSTED', vouchers: [{ sourceEvent: 'POST' }] });
    refused(await api.post('/api/v1/accounting/bills-of-entry').send(boeBody), 409, 'is already recorded');
    // The same port and number with a mistyped date is the same bill of entry, not another.
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    refused(await api.post('/api/v1/accounting/bills-of-entry').send({ ...boeBody, date: yesterday }), 409, `is already recorded, dated ${today}`);
    // Customs is owed in a plain liability account, not a tax account.
    refused(await api.post('/api/v1/accounting/bills-of-entry').send({ ...boeBody, number: '4567892', payableAccountId: accounts.output_igst }), 400, 'plain liability account');
    const listed = ok<{ id: string; number: string; supplierBill: { billNumber: string } | null }[]>(await api.get('/api/v1/accounting/bills-of-entry').query({ status: 'POSTED' }));
    expect(listed).toEqual([expect.objectContaining({ id: boe.id, number: '4567890', supplierBill: expect.objectContaining({ billNumber: goods.billNumber }) })]);
    // Dr Input IGST for the credit, Dr Customs Duty for the duty and the blocked IGST, Cr Customs Duty Payable for all of it.
    expect(await accountBalance(app, ctx.companyId, accounts.input_igst)).toBe('13875.00');
    expect(await accountBalance(app, ctx.companyId, accounts.customs_duty)).toBe('27844.00');
    expect(await accountBalance(app, ctx.companyId, accounts.customs_duty_payable)).toBe('-41719.00');

    // Services from abroad under reverse charge, in rupees: an import of services. No TDS, though the supplier has a
    // section: payments to suppliers abroad are under section 195, not covered yet.
    const { sections } = ok<{ sections: { id: string; code: string }[] }>(await api.get('/api/v1/accounting/tds'));
    const professionals = sections.find((x) => x.code === '194J(b)')!;
    ok(await api.patch(`/api/v1/suppliers/${supplier.id}`).send({ tdsSectionId: professionals.id }));
    const designItems = [{ description: 'Design services', accountId: accounts.legal_professional, quantity: 1, unitCost: 50000, gstRate: 18 }];
    refused(await bill({ reverseCharge: true, tdsSectionId: professionals.id, items: designItems }), 400, 'TDS is not deducted on an import');
    const design = ok<Bill>(await bill({ reverseCharge: true, items: designItems }));
    expect(design).toMatchObject({ isImport: true, reverseCharge: true, totalIgst: '9000', tdsSectionId: null, tdsAmount: '0' });
    // A bill of entry is for goods.
    refused(await api.post('/api/v1/accounting/bills-of-entry').send({ ...boeBody, number: '4567891', supplierBillId: design.id }), 400, 'is an import of services');

    const g3 = ok<Gstr3b>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ itc: 'books' }));
    expect(g3.itc.importGoods).toMatchObject({ igst: '14019.00', cess: '0.00' });
    expect(g3.itc.importServices).toMatchObject({ igst: '9000.00' });
    expect(g3.itc.reverseCharge).toMatchObject({ igst: '0.00' });
    expect(g3.outward.reverseCharge).toMatchObject({ taxable: '50000.00', igst: '9000.00' });
    expect(g3.itc.reversedRules).toMatchObject({ igst: '144.00' });
    expect(g3.inwardExempt).toEqual({ interState: '0.00', intraState: '0.00' });
    const register = ok<{ rows: { documentType: string; number: string; reference: string | null; interState: boolean }[] }>(await api.get('/api/v1/accounting/gst-reports/purchase-register'));
    // Imports are inter-state. The goods bill, with no GST, is left to its bill of entry, which carries the goods.
    expect(register.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ documentType: 'BILL_OF_ENTRY', number: '4567890', reference: 'INMAA1', interState: true }),
        expect.objectContaining({ documentType: 'BILL', number: design.billNumber, interState: true }),
      ]),
    );
    expect(register.rows.map((r) => r.number)).not.toContain(goods.billNumber);
    // So the 100 spindles count once in the inward HSN summary: at 5%, on the bill of entry.
    const hsn = ok<{ rows: { hsn: string; rate: string; quantity: string }[] }>(await api.get('/api/v1/accounting/gst-reports/hsn-summary').query({ side: 'inward' }));
    expect(hsn.rows.filter((r) => r.hsn === '84483310').map((r) => [r.rate, r.quantity])).toEqual([['5', '100']]);
    // A bill with GST keeps its lines, import or not: its credit was taken from the bill.
    expect(hsn.rows.filter((r) => r.hsn === '84485900').map((r) => [r.rate, r.quantity])).toEqual([['18', '10']]);

    // Voided: the voucher is reversed and the credit leaves GSTR-3B.
    refused(await api.post(`/api/v1/accounting/bills-of-entry/${boe.id}/void`).send({ reason: ' ' }), 400, 'Say why the bill of entry is voided');
    const voided = ok<BillOfEntry>(await api.post(`/api/v1/accounting/bills-of-entry/${boe.id}/void`).send({ reason: 'Recorded against the wrong port' }));
    expect(voided).toMatchObject({ status: 'VOID', vouchers: [{ sourceEvent: 'POST' }, { sourceEvent: 'REVERSE:POST' }] });
    expect(await accountBalance(app, ctx.companyId, accounts.customs_duty_payable)).toBe('0.00');
    const after = ok<Gstr3b>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ itc: 'books' }));
    expect(after.itc.importGoods).toMatchObject({ igst: '0.00' });
    // A void one does not stop the same bill of entry being recorded again.
    ok<BillOfEntry>(await api.post('/api/v1/accounting/bills-of-entry').send({ ...boeBody, portCode: 'INMAA1' }));

    // A bill carrying GST takes its credit itself (a foreign-currency bill could, before slice 9.4, and became an import):
    // a bill of entry on it would take the credit again.
    refused(await api.post('/api/v1/accounting/bills-of-entry').send({ ...boeBody, number: '4567893', supplierBillId: legacy.id }), 400, 'carries GST of 1800.00');
  });

  /**
   * Slice 9.4b: GSTR-2B's import sections (IMPG, and IMPGSEZ for goods from SEZ units) are matched to the bills of
   * entry by port, number and date, and linked or unlinked by hand. GSTR-3B 4(A)(1) is then the 2B's import IGST and
   * cess: a bill of entry not in it is held back, one the books lack is reversed in 4(B)(2), and a matched one's blocked
   * credit is reversed in 4(B)(1).
   */
  it("matches GSTR-2B's import section to the bills of entry, and takes 4(A)(1) from it", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const [y, m, d] = today.split('-');
    const portalDate = `${d}-${m}-${y}`;
    const lastDay = new Date(Date.UTC(Number(y), Number(m), 0)).toISOString().slice(0, 10);
    await activateBooks(app, ctx);
    const ownGstin = gstin('29AAACW1234K1Z');
    const sezGstin = gstin('33AABCS1234F1Z');
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: ownGstin } }));
    const record = async (number: string, portCode: string, lines: Record<string, unknown>[], more: Record<string, unknown> = {}) =>
      ok<BillOfEntry>(await api.post('/api/v1/accounting/bills-of-entry').send({ shopId: ctx.shopId, number, date: today, portCode, lines, ...more }));
    const line = (assessableValue: number, customsDuty: number, gstRate: number, more: Record<string, unknown> = {}) => ({ description: 'Machine parts', hsnCode: '84483310', assessableValue, customsDuty, gstRate, ...more });
    // IGST 5% on 2,77,500.
    const chennai = await record('4567890', 'INMAA1', [line(250000, 27500, 5)]);
    // IGST 18% on 1,10,000, and 12% on 1,200 whose credit is blocked: 19,800 + 144.
    const mumbai = await record('5550001', 'INBOM1', [line(100000, 10000, 18), line(1000, 200, 12, { description: 'Staff uniforms', hsnCode: '62052000', itcEligible: false })]);
    // Not in the 2B: its 9,900 is held back.
    const delhi = await record('6660001', 'INDEL4', [line(50000, 5000, 18)]);
    // From an SEZ unit: IMPGSEZ.
    const sez = await record('8880001', 'INMAA6', [line(10000, 0, 18)], { sezGstin });
    expect([chennai.igst, mumbai.igst, delhi.igst, sez.igst]).toEqual(['13875', '19944', '9900', '1800']);

    // The 2B: the Chennai, Mumbai and SEZ bills of entry as recorded, the Chennai number written with a leading zero,
    // and one at Chennai the books don't have.
    const boe = (portcode: string, boenum: string, txval: number, igst: number) => ({ refdt: portalDate, portcode, boenum, boedt: portalDate, isamd: 'N', txval, igst, cess: 0 });
    const file = Buffer.from(
      JSON.stringify({
        data: {
          gstin: ownGstin,
          rtnprd: `${m}${y}`,
          gendt: portalDate,
          docdata: {
            impg: [boe('INMAA1', '04567890', 277500, 13875), boe('INBOM1', '5550001', 111200, 19944), boe('INMAA1', '7770001', 20000, 3600)],
            impgsez: [{ ctin: sezGstin, trdnm: 'Chennai SEZ Unit', boe: [boe('INMAA6', '8880001', 10000, 1800)] }],
          },
        },
      }),
    );
    const uploaded = ok<{ id: string; documents: number; matched: number; skipped: Record<string, number> }>(await api.post('/api/v1/accounting/gstr2b').attach('files', file, 'gstr2b.json'));
    expect(uploaded).toMatchObject({ documents: 4, matched: 3, skipped: {} });
    const base = `/api/v1/accounting/gstr2b/${uploaded.id}`;
    const read = async () => ok<Gstr2bReconciliation>(await api.get(base));
    const row = (r: Gstr2bReconciliation, number: string) => r.documents.find((x) => x.number === number)!;

    let r = await read();
    expect(row(r, '04567890')).toMatchObject({ documentType: 'BILL_OF_ENTRY', portCode: 'INMAA1', status: 'MATCHED', matchedBy: 'AUTO', book: { id: chennai.id, kind: 'BILL_OF_ENTRY' } });
    expect(row(r, '5550001')).toMatchObject({ status: 'MATCHED', book: { id: mumbai.id } });
    expect(row(r, '8880001')).toMatchObject({ supplierGstin: sezGstin, portCode: 'INMAA6', status: 'MATCHED', book: { id: sez.id } });
    expect(row(r, '7770001')).toMatchObject({ status: 'MISSING_IN_BOOKS', book: null });
    expect(r.missingIn2b).toEqual([expect.objectContaining({ id: delhi.id, kind: 'BILL_OF_ENTRY', portCode: 'INDEL4' })]);

    // By hand: nothing free at Chennai for the one the books lack; another port's, or a bill, refused.
    expect(ok<unknown[]>(await api.get(`${base}/candidates`).query({ documentId: row(r, '7770001').id }))).toEqual([]);
    refused(await api.post(`${base}/documents/${row(r, '7770001').id}/link`).send({ billOfEntryId: delhi.id }), 400, 'Bill of entry 6660001 is at port INDEL4, not INMAA1');
    refused(await api.post(`${base}/documents/${row(r, '7770001').id}/link`).send({ supplierBillId: delhi.id }), 400, 'is matched to a bill of entry in the books');
    // Unlinked, it stays so when matched again, and is linked back by hand.
    ok(await api.post(`${base}/documents/${row(r, '04567890').id}/unlink`));
    ok(await api.post(`${base}/rematch`));
    r = await read();
    // Not matched back by number, though the Chennai bill of entry is free, nor suggested.
    expect(row(r, '04567890')).toMatchObject({ status: 'MISSING_IN_BOOKS', book: null });
    expect(ok<{ id: string }[]>(await api.get(`${base}/candidates`).query({ documentId: row(r, '04567890').id })).map((c) => c.id)).toEqual([chennai.id]);
    expect(ok<{ status: string }>(await api.post(`${base}/documents/${row(r, '04567890').id}/link`).send({ billOfEntryId: chennai.id })).status).toBe('MATCHED');
    expect(row(await read(), '04567890')).toMatchObject({ status: 'MATCHED', matchedBy: 'MANUAL' });
    // The list counts matched bills of entry as linked: 3 of the 4 documents.
    expect(ok<{ id: string; documentCount: number; linkedCount: number }[]>(await api.get('/api/v1/accounting/gstr2b')).find((i) => i.id === uploaded.id)).toMatchObject({ documentCount: 4, linkedCount: 3 });

    // GSTR-3B for the month: 4(A)(1) as the 2B shows it, 13,875 + 19,944 + 3,600 + 1,800; Mumbai's blocked 144 in
    // 4(B)(1); the 3,600 the books lack in 4(B)(2); Delhi held back.
    const g3 = ok<{ itcSource: string; itc: { importGoods: Amounts; reversedRules: Amounts; reversedOthers: Amounts; net: Amounts }; itcReversedBreakdown: { notInBooks: Amounts }; itcNotes: string[] }>(
      await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ from: `${y}-${m}-01`, to: lastDay }),
    );
    expect(g3.itcSource).toBe('GSTR2B');
    expect(g3.itc.importGoods).toMatchObject({ igst: '39219.00', cess: '0.00' });
    expect(g3.itc.reversedRules).toMatchObject({ igst: '144.00' });
    expect(g3.itcReversedBreakdown.notInBooks).toMatchObject({ igst: '3600.00' });
    expect(g3.itc.net).toMatchObject({ igst: '35475.00' });
    expect(g3.itcNotes).toContain('1 bill of entry with ₹9900.00 of credit is not in any GSTR-2B yet; the credit is taken in the month the 2B shows it');
    const json = JSON.parse((await api.get('/api/v1/accounting/gst-reports/gstr3b/json').query({ month: `${y}-${m}` })).text) as { itc_elg: { itc_avl: { ty: string; iamt: number }[] } };
    expect(json.itc_elg.itc_avl.find((x) => x.ty === 'IMPG')?.iamt).toBe(39219);
    // From the books, 4(A)(1) is the four bills of entry.
    const books = ok<Gstr3b>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ from: `${y}-${m}-01`, to: lastDay, itc: 'books' }));
    expect(books.itc.importGoods).toMatchObject({ igst: '45519.00' });

    // The CSV names the ports.
    const csv = await api.get(`${base}/csv`);
    expect(csv.text).toContain('"Bill of entry"');
    expect(csv.text).toContain('"Customs, port INDEL4"');

    // A matched bill of entry voided: the 2B document no longer counts as matched; matching again drops the link.
    ok(await api.post(`/api/v1/accounting/bills-of-entry/${mumbai.id}/void`).send({ reason: 'Recorded twice' }));
    expect(row(await read(), '5550001')).toMatchObject({ status: 'MISSING_IN_BOOKS', note: 'It was matched to bill of entry 5550001, which has since been voided' });
    expect(ok<{ droppedVoided: number }>(await api.post(`${base}/rematch`)).droppedVoided).toBe(1);
  });

  /** Review of 9.4: a bill of entry drafted from a goods-receipt import bill, from a supplier whose tax id is not a GSTIN. */
  it('drafts a bill of entry from a goods-receipt import bill, from a supplier whose tax id is not a GSTIN', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: gstin('29AAACW1234K1Z') } }));
    // A Singapore supplier: its UEN starts with digits but is no Indian GSTIN.
    const supplier = await asSystem(() =>
      prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('IMP'), supplierName: `Lion City Looms ${uniqueCode('')}`, taxId: '201912345K', country: 'Singapore' } }),
    );
    const product = ok<{ id: string }>(
      await api.post('/api/v1/products').send({ productCode: uniqueCode('P'), description: 'Ring spindles', uom: 'NOS', category: 'e2e', hsnCode: '84483310', purchasePrice: 2520, sellingPrice: 4000, gstRate: 18, plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }] }),
    );
    const gr = ok<{ id: string; items: { id: string }[] }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: today, shopId: ctx.shopId, supplierName: supplier.supplierName, items: [grLineItem({ productId: product.id, storageLocationId: ctx.storageLocationId, quantity: 100, purchaseRate: 2520 })] }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    // Billed in dollars: an import, and its goods carry no GST though the product has an 18% rate.
    const bill = ok<Bill>(await api.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).send({ supplierId: supplier.id, billDate: today, currency: 'USD', exchangeRate: 84 }));
    expect(bill).toMatchObject({ isImport: true, totalIgst: '0' });
    // A receipt bill's lines keep no description of their own: the draft takes the product's.
    const draft = ok<{ lines: { description: string; hsnCode: string | null; quantity: string }[] }>(await api.get(`/api/v1/accounting/bills-of-entry/from-bill/${bill.id}`));
    expect(draft.lines).toEqual([expect.objectContaining({ description: 'Ring spindles', hsnCode: '84483310', quantity: '100' })]);
  });

  /**
   * Review of 9.4b: an amendment in a later 2B counts only its change from an original whose credit was taken, even
   * after the bill of entry it was matched to was voided and recorded again (how a customs amendment is applied: bills
   * of entry cannot be edited); and a second amendment counts its change from the first.
   */
  it("takes only an amendment's change after the bill of entry is recorded again, and after a second amendment", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const [y, m, d] = today.split('-');
    const portalDate = `${d}-${m}-${y}`;
    await activateBooks(app, ctx);
    const ownGstin = gstin('29AAACW1234K1Z');
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: ownGstin } }));
    const month = (back: number) => {
      const first = new Date(Date.UTC(Number(y), Number(m) - 1 - back, 1));
      const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
      return { rtnprd: `${String(first.getUTCMonth() + 1).padStart(2, '0')}${first.getUTCFullYear()}`, from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
    };
    const record = async (number: string, portCode: string, assessableValue: number, customsDuty: number) =>
      ok<BillOfEntry>(await api.post('/api/v1/accounting/bills-of-entry').send({ shopId: ctx.shopId, number, date: today, portCode, lines: [{ description: 'Machine parts', hsnCode: '84483310', assessableValue, customsDuty, gstRate: 5 }] }));
    const boe = (portcode: string, boenum: string, txval: number, igst: number, isamd = 'N') => ({ refdt: portalDate, portcode, boenum, boedt: portalDate, isamd, txval, igst, cess: 0 });
    const upload = async (back: number, impg: object[], replace = false) => {
      const file = Buffer.from(JSON.stringify({ data: { gstin: ownGstin, rtnprd: month(back).rtnprd, gendt: portalDate, docdata: { impg } } }));
      const req = api.post('/api/v1/accounting/gstr2b');
      return ok<{ matched: number }>(await (replace ? req.field('replace', 'true') : req).attach('files', file, 'gstr2b.json'));
    };
    const gstr3b = async (back: number) =>
      ok<{ itcSource: string; itc: { importGoods: Amounts }; itcReversedBreakdown: { amendmentsDown: Amounts; notInBooks: Amounts } }>(
        await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ from: month(back).from, to: month(back).to }),
      );

    // IGST 5%: 13,875 at Chennai (on 2,77,500), 19,800 at Mumbai (on 3,96,000).
    const chennai = await record('4567890', 'INMAA1', 250000, 27500);
    await record('5550001', 'INBOM1', 360000, 36000);
    // Two months back, both are in the 2B and matched.
    const original = [boe('INMAA1', '4567890', 277500, 13875), boe('INBOM1', '5550001', 396000, 19800)];
    expect((await upload(2, original)).matched).toBe(2);
    // Customs amend the Chennai one. It is voided, and that month's 2B uploaded again before the new one is recorded, so
    // its document is left with no bill of entry; then it is recorded again with the new duty (IGST 15,000).
    ok(await api.post(`/api/v1/accounting/bills-of-entry/${chennai.id}/void`).send({ reason: 'Amended by customs' }));
    expect((await upload(2, original, true)).matched).toBe(1);
    await record('4567890', 'INMAA1', 250000, 50000);
    // Last month both are amended. Chennai's new bill of entry matches its amendment; Mumbai's is matched two months back.
    expect((await upload(1, [boe('INMAA1', '4567890', 300000, 15000, 'Y'), boe('INBOM1', '5550001', 432000, 21600, 'Y')])).matched).toBe(1);
    // Last month's 4(A)(1) is only the changes, 15,000 - 13,875 and 21,600 - 19,800: the originals' credit was taken.
    const last = await gstr3b(1);
    expect(last.itcSource).toBe('GSTR2B');
    expect(last.itc.importGoods).toMatchObject({ igst: '2925.00' });
    // This month Mumbai is amended again, down to 18,000: the drop from last month's amendment is reversed, and nothing
    // is added.
    await upload(0, [boe('INBOM1', '5550001', 360000, 18000, 'Y')]);
    const now = await gstr3b(0);
    expect(now.itc.importGoods).toMatchObject({ igst: '0.00' });
    expect(now.itcReversedBreakdown).toMatchObject({ amendmentsDown: { igst: '3600.00' }, notInBooks: { igst: '0.00' } });
  });
});
