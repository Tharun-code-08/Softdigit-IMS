import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Bill = { id: string; billNumber: string; taxableValue: string; totalCgst: string; totalSgst: string; totalIgst: string };
type Row = { id: string; number: string; documentType: string; portCode: string | null; status: string; accepted: boolean; matchedBy: string | null; book: { id: string; number: string } | null; differences: { field: string; portal: string; books: string }[]; note: string | null };
type Itc = { igst: string; cgst: string; sgst: string; cess: string; total: string };
type Reconciliation = {
  import: { id: string; gstin: string; period: string; documentCount: number; skipped: Record<string, number> };
  summary: { counts: Record<string, number>; itcIn2b: Itc; itcMatched: Itc; booksTax: Itc };
  documents: Row[];
  missingIn2b: { id: string; number: string; supplierNumber: string | null; earlier: boolean }[];
};

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * GSTR-2B reconciliation (accounting roadmap 2, slice 9.1): a month's 2B uploaded and matched to the bills by number;
 * a mismatch, a suggestion, a document not in the books and a bill not in the 2B; accepting, linking by hand, a
 * replacement upload keeping what was done by hand, a voided bill, the CSV, and removing the upload.
 */
describe('GSTR-2B reconciliation (e2e)', () => {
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

  it('matches a month of supplier documents to the bills, and keeps what was done by hand', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const [y, m, d] = today.split('-');
    const portalDate = `${d}-${m}-${y}`;
    const { accounts } = await activateBooks(app, ctx);

    const ownGstin = gstin('29AAACW1234K1Z');
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: ownGstin } }));
    const supplier = (name: string, taxId: string) =>
      asSystem(() => prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `${name} ${uniqueCode('')}`, taxId } }));
    const mysoreGstin = gstin('29AAFCM4321P1Z');
    const puneGstin = gstin('27AABCP5678Q1Z');
    const mysore = await supplier('Mysore Mills', mysoreGstin);
    const pune = await supplier('Pune Plastics', puneGstin);
    const b1 = ok<Bill>(await api.post('/api/v1/supplier-bills').send({ supplierId: mysore.id, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: 'MM/101', items: [{ description: 'Packing material', accountId: accounts.misc_expenses, hsnCode: '4819', quantity: 10, unitCost: 1000, gstRate: 18 }] }));
    const b2 = ok<Bill>(await api.post('/api/v1/supplier-bills').send({ supplierId: mysore.id, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: 'MM/102', items: [{ description: 'Packing material', accountId: accounts.misc_expenses, hsnCode: '4819', quantity: 10, unitCost: 500, gstRate: 18 }] }));
    const b3 = ok<Bill>(await api.post('/api/v1/supplier-bills').send({ supplierId: pune.id, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: 'PP-0042', items: [{ description: 'Packing material', accountId: accounts.misc_expenses, hsnCode: '4819', quantity: 10, unitCost: 200, gstRate: 18 }] }));
    const b4 = ok<Bill>(await api.post('/api/v1/supplier-bills').send({ supplierId: mysore.id, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: 'MM/104', items: [{ description: 'Packing material', accountId: accounts.misc_expenses, hsnCode: '4819', quantity: 10, unitCost: 100, gstRate: 18 }] }));

    // The 2B, built from the bills' own totals: MM/101 as booked, MM/102 with 200 more taxable value, PP/42 (the
    // number written differently), MM/150 not booked at all, and a bill of entry from the import section (IMPG, read
    // since slice 9.4b) that the books don't have.
    const n = (v: string) => Number(v);
    const inv = (inum: string, bill: Pick<Bill, 'taxableValue' | 'totalCgst' | 'totalSgst' | 'totalIgst'>, extra = 0) => ({
      inum,
      typ: 'R',
      dt: portalDate,
      val: n(bill.taxableValue) + n(bill.totalCgst) + n(bill.totalSgst) + n(bill.totalIgst) + extra * 1.18,
      pos: '29',
      rev: 'N',
      itcavl: 'Y',
      txval: n(bill.taxableValue) + extra,
      igst: n(bill.totalIgst) + (n(bill.totalIgst) ? extra * 0.18 : 0),
      cgst: n(bill.totalCgst) + (n(bill.totalCgst) ? extra * 0.09 : 0),
      sgst: n(bill.totalSgst) + (n(bill.totalSgst) ? extra * 0.09 : 0),
      cess: 0,
    });
    const file = (gstinFor: string) =>
      Buffer.from(
        JSON.stringify({
          chksum: 'test',
          data: {
            gstin: gstinFor,
            rtnprd: `${m}${y}`,
            gendt: portalDate,
            docdata: {
              b2b: [
                { ctin: mysoreGstin, trdnm: 'Mysore Mills', supfildt: portalDate, supprd: `${m}${y}`, inv: [inv('mm-101', b1), inv('MM/102', b2, 200), { ...inv('MM/150', b4), txval: 3000, cgst: 270, sgst: 270, val: 3540 }] },
                { ctin: puneGstin, trdnm: 'Pune Plastics', inv: [inv('PP/42', b3)] },
              ],
              impg: [{ refdt: portalDate, portcode: 'INMAA1', boenum: '1234567', boedt: portalDate, txval: 50000, igst: 9000 }],
            },
          },
        }),
      );

    // Another company's GSTIN is refused.
    const other = await api.post('/api/v1/accounting/gstr2b').attach('files', file(gstin('07AAACX9999X1Z')), 'gstr2b.json');
    expect(other.status).toBe(400);
    expect(JSON.stringify(other.body)).toContain('not one of your GSTINs');

    // Uploaded: MM/101 and MM/102 linked by number.
    const uploaded = ok<{ id: string; documents: number; matched: number; skipped: Record<string, number> }>(await api.post('/api/v1/accounting/gstr2b').attach('files', file(ownGstin), 'gstr2b.json'));
    expect(uploaded).toMatchObject({ documents: 5, matched: 2 });
    expect(uploaded.skipped).toEqual({});
    const base = `/api/v1/accounting/gstr2b/${uploaded.id}`;
    const read = async () => ok<Reconciliation>(await api.get(base));
    const row = (r: Reconciliation, number: string) => r.documents.find((x) => x.number === number)!;

    let r = await read();
    expect(r.import).toMatchObject({ gstin: ownGstin, period: `${y}-${m}`, documentCount: 5, skipped: {} });
    expect(row(r, 'mm-101')).toMatchObject({ status: 'MATCHED', matchedBy: 'AUTO', book: { id: b1.id } });
    expect(row(r, 'MM/102')).toMatchObject({ status: 'MISMATCH', book: { id: b2.id } });
    expect(row(r, 'MM/102').differences.map((x) => x.field)).toEqual(['taxable', 'cgst', 'sgst']);
    expect(row(r, 'MM/102').differences[0]).toEqual({ field: 'taxable', portal: '5200.00', books: '5000.00' });
    expect(row(r, 'PP/42')).toMatchObject({ status: 'SUGGESTED', book: { id: b3.id } });
    expect(row(r, 'MM/150')).toMatchObject({ status: 'MISSING_IN_BOOKS', book: null });
    expect(row(r, '1234567')).toMatchObject({ documentType: 'BILL_OF_ENTRY', portCode: 'INMAA1', status: 'MISSING_IN_BOOKS', book: null });
    expect(r.missingIn2b.map((b) => b.id)).toEqual([b4.id]);
    expect(r.summary.counts).toEqual({ MATCHED: 1, MISMATCH: 1, SUGGESTED: 1, MISSING_IN_BOOKS: 2, accepted: 0, missingIn2b: 1 });
    expect(r.summary.itcMatched.total).toBe((n(b1.totalCgst) + n(b1.totalSgst) + n(b1.totalIgst)).toFixed(2));

    // The same month again is refused unless replacing.
    const again = await api.post('/api/v1/accounting/gstr2b').attach('files', file(ownGstin), 'gstr2b.json');
    expect(again.status).toBe(409);

    // Accepting: nothing to accept on a match; the mismatch accepted with a note counts as matched credit.
    expect((await api.post(`${base}/documents/${row(r, 'mm-101').id}/accept`).send({ note: 'Nothing wrong here' })).status).toBe(400);
    ok(await api.post(`${base}/documents/${row(r, 'MM/102').id}/accept`).send({ note: 'Supplier billed freight on the invoice' }));
    // Linking by hand: the suggestion confirmed; a bill of another supplier, or one already matched, refused.
    const candidates = ok<{ id: string }[]>(await api.get(`${base}/candidates`).query({ documentId: row(r, 'PP/42').id }));
    expect(candidates[0].id).toBe(b3.id);
    ok(await api.post(`${base}/documents/${row(r, 'PP/42').id}/link`).send({ supplierBillId: b3.id }));
    const wrongSupplier = await api.post(`${base}/documents/${row(r, 'MM/150').id}/link`).send({ supplierBillId: b3.id });
    expect(wrongSupplier.status).toBe(400);
    expect(JSON.stringify(wrongSupplier.body)).toContain(`not from ${mysoreGstin}`);
    expect((await api.post(`${base}/documents/${row(r, 'MM/150').id}/link`).send({ supplierBillId: b1.id })).status).toBe(409);
    // Not in the books: accepted as it stands.
    expect((await api.post(`${base}/documents/${row(r, 'MM/150').id}/accept`).send({ note: 'no' })).status).toBe(400);
    ok(await api.post(`${base}/documents/${row(r, 'MM/150').id}/accept`).send({ note: 'Not our purchase; supplier asked to amend' }));

    r = await read();
    expect(row(r, 'PP/42')).toMatchObject({ status: 'MATCHED', matchedBy: 'MANUAL' });
    expect(row(r, 'MM/102')).toMatchObject({ status: 'MISMATCH', accepted: true });
    expect(row(r, 'MM/150')).toMatchObject({ status: 'MISSING_IN_BOOKS', accepted: true });
    expect(r.summary.counts).toMatchObject({ MATCHED: 2, MISMATCH: 1, SUGGESTED: 0, MISSING_IN_BOOKS: 2, accepted: 2 });

    // Uploaded again to replace it: the hand-made link and both acceptances carry over.
    const replaced = ok<{ id: string; replaced: boolean; keptByHand: number }>(await api.post('/api/v1/accounting/gstr2b').field('replace', 'true').attach('files', file(ownGstin), 'gstr2b.json'));
    expect(replaced).toMatchObject({ id: uploaded.id, replaced: true, keptByHand: 3 });
    r = await read();
    expect(row(r, 'PP/42')).toMatchObject({ status: 'MATCHED', matchedBy: 'MANUAL', book: { id: b3.id } });
    expect(row(r, 'MM/102')).toMatchObject({ status: 'MISMATCH', accepted: true });
    expect(row(r, 'MM/150')).toMatchObject({ accepted: true });

    // A matched bill voided: its document no longer counts as matched; matching again drops the link.
    ok(await api.post(`/api/v1/supplier-bills/${b1.id}/void`).send({ reason: 'Entered twice' }));
    r = await read();
    expect(row(r, 'mm-101')).toMatchObject({ status: 'MISSING_IN_BOOKS', note: `It was matched to ${b1.billNumber}, which has since been voided` });
    expect(ok<{ droppedVoided: number }>(await api.post(`${base}/rematch`)).droppedVoided).toBe(1);

    // The CSV, to chase suppliers with.
    const csv = await api.get(`${base}/csv`);
    expect(csv.status).toBe(200);
    expect(String(csv.headers['content-disposition'])).toContain(`gstr2b-reconciliation-${ownGstin}-${y}-${m}.csv`);
    expect(csv.text).toContain('"Mismatch"');
    expect(csv.text).toContain('"Not in GSTR-2B"');
    expect(csv.text).toContain(`"${b4.billNumber}"`);

    // Listed, then removed; the bills stay.
    expect(ok<{ id: string; linkedCount: number }[]>(await api.get('/api/v1/accounting/gstr2b'))).toEqual([expect.objectContaining({ id: uploaded.id, linkedCount: 2 })]);
    ok(await api.delete(base));
    expect(ok<unknown[]>(await api.get('/api/v1/accounting/gstr2b'))).toEqual([]);
    expect(await asSystem(() => prisma.supplierBillHeader.count({ where: { id: { in: [b2.id, b3.id, b4.id] } } }))).toBe(3);
  });

  /**
   * Slice 9.2: GSTR-3B for a whole month takes table 4 from that month's GSTR-2B once uploaded: the 2B's credit in
   * 4(A)(5), its documents not in the books and tax above the bill reversed in 4(B)(2), unavailable credit in 4(D)(2),
   * and bills not in the 2B held back; the books when asked, and for a part of a month.
   */
  it("takes GSTR-3B table 4 from the month's GSTR-2B", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const [y, m, d] = today.split('-');
    const portalDate = `${d}-${m}-${y}`;
    const lastDay = new Date(Date.UTC(Number(y), Number(m), 0)).toISOString().slice(0, 10);
    const { accounts } = await activateBooks(app, ctx);
    const ownGstin = gstin('29AAACW1234K1Z');
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: ownGstin } }));
    const mysoreGstin = gstin('29AAFCM4321P1Z');
    const mysore = await asSystem(() => prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Mysore Mills ${uniqueCode('')}`, taxId: mysoreGstin } }));
    const bill = async (supplierInvoiceNumber: string, unitCost: number) =>
      ok<Bill>(await api.post('/api/v1/supplier-bills').send({ supplierId: mysore.id, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber, items: [{ description: 'Packing material', accountId: accounts.misc_expenses, hsnCode: '4819', quantity: 10, unitCost, gstRate: 18 }] }));
    await bill('MM/201', 1000); // 900 + 900, in the 2B as booked
    await bill('MM/202', 500); // 450 + 450, the 2B shows 468 + 468
    await bill('MM/203', 100); // 90 + 90, not in the 2B: held back

    const books = ok<{ itcSource: string; itc: { others: { cgst: string } }; itcNotes: string[] }>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ from: `${y}-${m}-01`, to: lastDay }));
    expect(books.itcSource).toBe('BOOKS');
    expect(books.itc.others.cgst).toBe('1440.00');
    expect(books.itcNotes.join(' ')).toContain('upload the GSTR-2B for');

    const inv = (inum: string, txval: number, gst: number, more: object = {}) => ({ inum, typ: 'R', dt: portalDate, val: txval + 2 * gst, pos: '29', rev: 'N', itcavl: 'Y', txval, igst: 0, cgst: gst, sgst: gst, cess: 0, ...more });
    const file = Buffer.from(
      JSON.stringify({
        data: {
          gstin: ownGstin,
          rtnprd: `${m}${y}`,
          docdata: {
            b2b: [{ ctin: mysoreGstin, inv: [inv('MM/201', 10000, 900), inv('MM/202', 5200, 468), inv('MM/250', 3000, 270), inv('MM/260', 1000, 30, { itcavl: 'N', rsn: 'P' })] }],
            cdnr: [{ ctin: mysoreGstin, nt: [{ ntnum: 'CN-9', typ: 'C', suptyp: 'R', dt: portalDate, val: 1180, rev: 'N', itcavl: 'Y', txval: 1000, igst: 0, cgst: 90, sgst: 90, cess: 0 }] }],
          },
        },
      }),
    );
    ok(await api.post('/api/v1/accounting/gstr2b').attach('files', file, 'gstr2b.json'));

    type Itc = { cgst: string };
    const r = ok<{
      itcSource: string;
      gstr2b: { period: string } | null;
      itc: { others: Itc; reversedOthers: Itc; reversedRules: Itc; ineligible: Itc; net: Itc };
      itcReversedBreakdown: { creditNotes: Itc; notInBooks: Itc; aboveBooks: Itc };
      itcHeldBack: { cgst: string; bills: number };
      itcNotes: string[];
    }>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ from: `${y}-${m}-01`, to: lastDay }));
    expect(r.itcSource).toBe('GSTR2B');
    expect(r.gstr2b?.period).toBe(`${y}-${m}`);
    // 4(A)(5): MM/201, MM/202 at the 2B's figure and MM/250 (not booked): 900 + 468 + 270.
    expect(r.itc.others.cgst).toBe('1638.00');
    // 4(B)(2): the credit note 90, MM/250 not in the books 270, MM/202's 18 above the bill.
    expect(r.itcReversedBreakdown).toMatchObject({ creditNotes: { cgst: '90.00' }, notInBooks: { cgst: '270.00' }, aboveBooks: { cgst: '18.00' } });
    expect(r.itc.reversedOthers.cgst).toBe('378.00');
    expect(r.itc.ineligible.cgst).toBe('30.00');
    expect(r.itc.net.cgst).toBe('1260.00');
    expect(r.itcHeldBack).toMatchObject({ cgst: '90.00', bills: 1 });

    // The books when asked; and a part of the month cannot use the 2B.
    expect(ok<{ itcSource: string }>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ from: `${y}-${m}-01`, to: lastDay, itc: 'books' })).itcSource).toBe('BOOKS');
    const partOfMonth = ok<{ itcSource: string; itcNotes: string[] }>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ from: `${y}-${m}-02`, to: lastDay }));
    expect(partOfMonth.itcSource).toBe('BOOKS');
    expect(partOfMonth.itcNotes[0]).toContain('covers a whole month');

    // The portal JSON carries the same table 4.
    const json = JSON.parse((await api.get('/api/v1/accounting/gst-reports/gstr3b/json').query({ month: `${y}-${m}` })).text) as { itc_elg: { itc_avl: { ty: string; camt: number }[]; itc_rev: { ty: string; camt: number }[]; itc_inelg: { ty: string; camt: number }[] } };
    expect(json.itc_elg.itc_avl.find((x) => x.ty === 'OTH')?.camt).toBe(1638);
    expect(json.itc_elg.itc_rev.find((x) => x.ty === 'OTH')?.camt).toBe(378);
    expect(json.itc_elg.itc_inelg.find((x) => x.ty === 'OTH')?.camt).toBe(30);
  });

  it('drops an acceptance when the link it was given for changes, keeps an unlink, and takes one upload of a month at a time', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const [y, m, d] = today.split('-');
    const portalDate = `${d}-${m}-${y}`;
    const { accounts } = await activateBooks(app, ctx);
    const ownGstin = gstin('29AAACV2345L1Z');
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: ownGstin } }));
    const supplierGstin = gstin('29AAFCK6543R1Z');
    const supplier = await asSystem(() => prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Kolar Cartons ${uniqueCode('')}`, taxId: supplierGstin } }));
    const bill = async (number: string, unitCost: number) =>
      ok<Bill>(await api.post('/api/v1/supplier-bills').send({ supplierId: supplier.id, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: number, items: [{ description: 'Cartons', accountId: accounts.misc_expenses, hsnCode: '4819', quantity: 10, unitCost, gstRate: 18 }] }));
    const inv = (inum: string, txval: number) => ({ inum, typ: 'R', dt: portalDate, val: txval * 1.18, pos: '29', rev: 'N', itcavl: 'Y', txval, igst: 0, cgst: txval * 0.09, sgst: txval * 0.09, cess: 0 });
    const file = (docs: ReturnType<typeof inv>[]) =>
      Buffer.from(JSON.stringify({ chksum: 'test', data: { gstin: ownGstin, rtnprd: `${m}${y}`, gendt: portalDate, docdata: { b2b: [{ ctin: supplierGstin, trdnm: 'Kolar Cartons', inv: docs }] } } }));
    const upload = (docs: ReturnType<typeof inv>[], replace = false) => {
      const req = api.post('/api/v1/accounting/gstr2b');
      return (replace ? req.field('replace', 'true') : req).attach('files', file(docs), 'gstr2b.json');
    };

    const b1 = await bill('KC/201', 1000);
    const uploaded = ok<{ id: string }>(await upload([inv('KC/201', 10000), inv('KC/202', 4000)]));
    const base = `/api/v1/accounting/gstr2b/${uploaded.id}`;
    const read = async () => ok<Reconciliation>(await api.get(base));
    const row = (r: Reconciliation, number: string) => r.documents.find((x) => x.number === number)!;
    let r = await read();
    expect(row(r, 'KC/201')).toMatchObject({ status: 'MATCHED', book: { id: b1.id } });
    expect(row(r, 'KC/202')).toMatchObject({ status: 'MISSING_IN_BOOKS' });

    // Accepted as not in the books; then the bill is booked, with other figures, and matching links it: the
    // acceptance was for "not in the books", so the new difference needs a new look.
    ok(await api.post(`${base}/documents/${row(r, 'KC/202').id}/accept`).send({ note: 'Not ours, supplier asked to amend' }));
    const b2 = await bill('KC/202', 350);
    ok(await api.post(`${base}/rematch`));
    r = await read();
    expect(row(r, 'KC/202')).toMatchObject({ status: 'MISMATCH', accepted: false, book: { id: b2.id } });

    // The difference accepted; the month uploaded again with that document's figures changed: the acceptance is
    // not carried over to figures nobody looked at.
    ok(await api.post(`${base}/documents/${row(r, 'KC/202').id}/accept`).send({ note: 'Supplier added freight' }));
    ok(await upload([inv('KC/201', 10000), inv('KC/202', 4100)], true));
    r = await read();
    expect(row(r, 'KC/202')).toMatchObject({ status: 'MISMATCH', accepted: false });

    // A wrong automatic match unlinked stays unlinked: matching again, or uploading again, leaves it, and it is not
    // suggested back to that bill either, so it can be accepted as not in the books.
    ok(await api.post(`${base}/documents/${row(r, 'KC/201').id}/unlink`));
    ok(await api.post(`${base}/rematch`));
    expect(row(await read(), 'KC/201')).toMatchObject({ status: 'MISSING_IN_BOOKS', book: null });
    ok(await upload([inv('KC/201', 10000), inv('KC/202', 4100)], true));
    r = await read();
    expect(row(r, 'KC/201')).toMatchObject({ status: 'MISSING_IN_BOOKS', book: null });
    expect(r.missingIn2b.map((b) => b.id)).toContain(b1.id);
    ok(await api.post(`${base}/documents/${row(r, 'KC/201').id}/accept`).send({ note: 'Not the bill we booked' }));

    // Two uploads of the month at once: one after the other, never both sets of documents.
    const [first, second] = await Promise.all([upload([inv('KC/201', 10000), inv('KC/202', 4100)], true), upload([inv('KC/201', 10000), inv('KC/202', 4100)], true)]);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(await asSystem(() => prisma.gstr2bDocument.count({ where: { importId: uploaded.id } }))).toBe(2);

    // Files far larger than a 2B that can be reconciled are refused before they are read.
    const big = Buffer.alloc(18 * 1024 * 1024, 0x20);
    const huge = await api.post('/api/v1/accounting/gstr2b').attach('files', big, 'a.json').attach('files', big, 'b.json').attach('files', big, 'c.json');
    expect(huge.status).toBe(400);
    expect(huge.body.error ?? huge.body).toMatchObject({ code: 'GSTR2B_TOO_LARGE' });
  });

  it("doesn't take credit twice on a bill a month filed from the books already took, and says so either way", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const [y, m, d] = today.split('-');
    const portalDate = `${d}-${m}-${y}`;
    const lastDay = new Date(Date.UTC(Number(y), Number(m), 0)).toISOString().slice(0, 10);
    // A day in the month before: its GSTR-3B took credit from the books (no 2B uploaded for it).
    const prev = new Date(Date.UTC(Number(y), Number(m) - 2, 10)).toISOString().slice(0, 10);
    const ownGstin = gstin('29AAACU3456M1Z');
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: ownGstin } }));
    const supplierGstin = gstin('29AAFCT7654S1Z');
    const supplier = await asSystem(() => prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Tumkur Traders ${uniqueCode('')}`, taxId: supplierGstin } }));
    const bill = async (number: string, billDate: string, unitCost: number, accountId?: string) =>
      ok<Bill>(await api.post('/api/v1/supplier-bills').send({ supplierId: supplier.id, shopId: ctx.shopId, billDate, supplierInvoiceNumber: number, items: [{ description: 'Stock', ...(accountId ? { accountId } : {}), hsnCode: '4819', quantity: 10, unitCost, gstRate: 18 }] }));
    // Booked last month, before the books here start (they start today).
    const late = await bill('TT/301', prev, 1000);
    const { accounts } = await activateBooks(app, ctx);
    const current = await bill('TT/302', today, 500, accounts.misc_expenses);
    // The supplier reported last month's invoice late: it is in this month's 2B, with this month's invoice.
    const inv = (inum: string, b: Bill) => ({ inum, typ: 'R', dt: portalDate, val: 0, pos: '29', rev: 'N', itcavl: 'Y', txval: Number(b.taxableValue), igst: 0, cgst: Number(b.totalCgst), sgst: Number(b.totalSgst), cess: 0 });
    const file = Buffer.from(JSON.stringify({ chksum: 'test', data: { gstin: ownGstin, rtnprd: `${m}${y}`, gendt: portalDate, docdata: { b2b: [{ ctin: supplierGstin, trdnm: 'Tumkur Traders', inv: [inv('TT/301', late), inv('TT/302', current)] }] } } }));
    ok(await api.post('/api/v1/accounting/gstr2b').attach('files', file, 'gstr2b.json'));

    const r = ok<{ itcSource: string; itc: { others: { cgst: string } }; itcNotes: string[] }>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ from: `${y}-${m}-01`, to: lastDay }));
    expect(r.itcSource).toBe('GSTR2B');
    // Only this month's bill: last month's was taken last month, from the books.
    expect(r.itc.others.cgst).toBe(Number(current.totalCgst).toFixed(2));
    expect(r.itcNotes.join(' ')).toMatch(/1 document is for bills booked in an earlier month whose GSTR-3B took credit from the books .*TT\/301/);

    // The other way round: last month's GSTR-3B from the books, with its bill already taken in a 2B... is warned about.
    // (Here last month has no 2B and no bill taken in an earlier one: no warning.)
    const before = ok<{ itcSource: string; itcNotes: string[] }>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ from: `${prev.slice(0, 7)}-01`, to: new Date(Date.UTC(Number(y), Number(m) - 1, 0)).toISOString().slice(0, 10) }));
    expect(before.itcSource).toBe('BOOKS');
    expect(before.itcNotes.join(' ')).not.toContain('already taken in an earlier month');
  });
});
