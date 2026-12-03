import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Tax = { igst: string; cgst: string; sgst: string; cess: string };
type Gstr3b = {
  itcSource: string;
  itc: { others: Tax; reversedOthers: Tax; reclaimed: Tax; net: Tax };
  itcReclaimed: { month: string; document: string; reason: string; reclaimed: Tax }[];
  itcReclaimable: (Tax & { documents: number }) | null;
  reclaimBalance: Tax | null;
  filing: { id: string; filedOn: string; arn: string | null; itcSource: string } | null;
  itcNotes: string[];
};
type Ledger = { gstin: string; balance: Tax; months: { id: string; month: string; arn: string | null; reversed: Tax & { documents: number }; reclaimed: Tax & { documents: number }; balance: Tax; canUndo: boolean }[] }[];
type Reconciliation = { import: { id: string }; documents: { id: string; number: string; status: string }[] };

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;
const monthOf = (y: number, m: number) => new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 7);
const lastDayOf = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

/**
 * GSTR-3B 4(D)(1) (accounting roadmap 2, slice 9.7): a supplier's invoice in August's GSTR-2B with no bill is reversed
 * under 4(B)(2); August is marked as filed; the bill is booked and matched in September, whose GSTR-3B takes the credit
 * back in 4(A)(5) and shows it in 4(D)(1); marking September as filed records that, so October takes nothing back; only
 * the latest month can be undone. (August and September stand for the months two and one before today.)
 */
describe('GSTR-3B 4(D)(1) reclaims (e2e)', () => {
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

  it('takes back in a later month what an earlier filed month reversed, once, and undoes only the latest month', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const [y, m] = today.split('-').map(Number);
    const august = monthOf(y, m - 2);
    const september = monthOf(y, m - 1);
    const october = monthOf(y, m);
    const ownGstin = gstin('29AAACR5678N1Z');
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: ownGstin } }));
    const supplierGstin = gstin('29AAFCR8765Q1Z');
    const supplier = await asSystem(() => prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Raichur Rice ${uniqueCode('')}`, taxId: supplierGstin } }));

    // The bill for RR/900, booked in September under a number of its own (so nothing matches it by number): dated before
    // the books start, as the books here start today.
    let billId = '';
    await activateBooks(app, ctx, {
      beforeActivate: async () => {
        const bill = ok<{ id: string }>(
          await api.post('/api/v1/supplier-bills').send({ supplierId: supplier.id, shopId: ctx.shopId, billDate: `${september}-12`, supplierInvoiceNumber: 'RR-900-B', items: [{ description: 'Rice', hsnCode: '1006', quantity: 10, unitCost: 300, gstRate: 18 }] }),
        );
        billId = bill.id;
      },
    });

    const portal = (month: string, day: string) => `${day}-${month.slice(5, 7)}-${month.slice(0, 4)}`;
    const upload = async (month: string, b2b: object[], cdnr: object[] = []) => {
      const file = Buffer.from(JSON.stringify({ chksum: 'test', data: { gstin: ownGstin, rtnprd: `${month.slice(5, 7)}${month.slice(0, 4)}`, gendt: portal(month, '14'), docdata: { b2b, ...(cdnr.length ? { cdnr } : {}) } } }));
      return ok<{ id: string }>(await api.post('/api/v1/accounting/gstr2b').attach('files', file, `gstr2b-${month}.json`));
    };
    const inv = (inum: string, month: string, txval: number, gst: number) => ({ inum, typ: 'R', dt: portal(month, '10'), val: txval + 2 * gst, pos: '29', rev: 'N', itcavl: 'Y', txval, igst: 0, cgst: gst, sgst: gst, cess: 0 });
    const gstr3b = async (month: string) => ok<Gstr3b>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ from: `${month}-01`, to: lastDayOf(month) }));
    const filings = '/api/v1/accounting/gst-reports/gstr3b/filings';

    // August: RR/900 is in the 2B with no bill matched, and a credit note.
    const augustImport = await upload(august, [{ ctin: supplierGstin, inv: [inv('RR/900', august, 3000, 270)] }], [{ ctin: supplierGstin, nt: [{ ntnum: 'RCN-1', typ: 'C', suptyp: 'R', dt: portal(august, '11'), val: 590, rev: 'N', itcavl: 'Y', txval: 500, igst: 0, cgst: 45, sgst: 45, cess: 0 }] }]);
    const aug = await gstr3b(august);
    expect(aug.itcSource).toBe('GSTR2B');
    expect(aug.itc.reversedOthers.cgst).toBe('315.00');
    // Of 4(B)(2), only RR/900 may be taken back later; the credit note may not.
    expect(aug.itcReclaimable).toMatchObject({ cgst: '270.00', documents: 1 });
    expect(aug.itc.reclaimed.cgst).toBe('0.00');
    expect(aug.filing).toBeNull();

    // Filing dates: after the month ends and not in the future.
    expect((await api.post(filings).send({ month: august, filedOn: lastDayOf(august) })).status).toBe(400);
    expect((await api.post(filings).send({ month: october, filedOn: today })).status).toBe(400);
    const augFiled = ok<{ id: string; reversed: Tax & { documents: number }; reclaimed: Tax }>(await api.post(filings).send({ month: august, filedOn: today, arn: 'aa2908260123456' }));
    expect(augFiled.reversed).toMatchObject({ cgst: '270.00', sgst: '270.00', documents: 1 });
    expect((await api.post(filings).send({ month: august, filedOn: today })).status).toBe(409);
    expect((await gstr3b(august)).filing).toMatchObject({ arn: 'AA2908260123456', itcSource: 'GSTR2B' });

    // September from the books (no 2B yet): nothing is taken back, and it says why.
    const septBooks = await gstr3b(september);
    expect(septBooks.itcSource).toBe('BOOKS');
    expect(septBooks.itc.reclaimed.cgst).toBe('0.00');
    expect(septBooks.itcNotes.join(' ')).toContain('taken back (4(D)(1)) only when input tax credit comes from the GSTR-2B');

    // September's 2B, with another invoice. RR/900 is still not matched: nothing to take back yet.
    await upload(september, [{ ctin: supplierGstin, inv: [inv('RR/950', september, 1000, 90)] }]);
    expect((await gstr3b(september)).itc.reclaimed.cgst).toBe('0.00');

    // The bill is matched to RR/900 by hand: September takes August's 270 + 270 back.
    const rec = ok<Reconciliation>(await api.get(`/api/v1/accounting/gstr2b/${augustImport.id}`));
    const rr900 = rec.documents.find((d) => d.number === 'RR/900')!;
    ok(await api.post(`/api/v1/accounting/gstr2b/${augustImport.id}/documents/${rr900.id}/link`).send({ supplierBillId: billId }));
    const sept = await gstr3b(september);
    expect(sept.itc.reclaimed).toEqual({ taxable: '0.00', igst: '0.00', cgst: '270.00', sgst: '270.00', cess: '0.00' });
    // 4(A)(5): RR/950's 90 and the 270 taken back.
    expect(sept.itc.others.cgst).toBe('360.00');
    expect(sept.itcReclaimed).toEqual([expect.objectContaining({ month: august, document: `RR/900 (${supplierGstin})`, reason: 'NOT_IN_BOOKS', reclaimed: expect.objectContaining({ cgst: '270.00' }) })]);
    expect(sept.reclaimBalance?.cgst).toBe('270.00');
    const json = JSON.parse((await api.get('/api/v1/accounting/gst-reports/gstr3b/json').query({ month: september })).text) as { itc_elg: { itc_inelg: { ty: string; camt: number }[] } };
    expect(json.itc_elg.itc_inelg.find((x) => x.ty === 'RUL')?.camt).toBe(270);

    // Months are marked in order: October needs September first (and October has not ended anyway).
    const septFiled = ok<{ id: string; reclaimed: Tax & { documents: number } }>(await api.post(filings).send({ month: september, filedOn: today }));
    expect(septFiled.reclaimed).toMatchObject({ cgst: '270.00', documents: 1 });

    // October (its 2B uploaded) takes nothing back again.
    await upload(october, [{ ctin: supplierGstin, inv: [inv('RR/990', october, 100, 9)] }]);
    expect((await gstr3b(october)).itc.reclaimed.cgst).toBe('0.00');
    // September, filed, shows what it recorded, whatever happens to the documents after.
    ok(await api.post(`/api/v1/accounting/gstr2b/${augustImport.id}/documents/${rr900.id}/unlink`).send({}));
    expect((await gstr3b(september)).itc.reclaimed.cgst).toBe('270.00');
    expect((await gstr3b(october)).itcNotes.join(' ')).toContain('reversed again now');
    ok(await api.post(`/api/v1/accounting/gstr2b/${augustImport.id}/documents/${rr900.id}/link`).send({ supplierBillId: billId }));

    // The ledger: August reversed 270; September took it back, and reversed RR/950's 90 (no bill yet) for later.
    const ledger = ok<Ledger>(await api.get(filings));
    expect(ledger).toHaveLength(1);
    expect(ledger[0].gstin).toBe(ownGstin);
    expect(ledger[0].months.map((x) => [x.month, x.reversed.cgst, x.reclaimed.cgst, x.balance.cgst, x.canUndo])).toEqual([
      [august, '270.00', '0.00', '270.00', false],
      [september, '90.00', '270.00', '90.00', true],
    ]);
    expect(ledger[0].balance.cgst).toBe('90.00');

    // Only the latest month can be undone, with a reason; the audit log keeps both.
    expect((await api.post(`${filings}/${augFiled.id}/undo`).send({ reason: 'Wrong month' })).status).toBe(400);
    expect((await api.post(`${filings}/${septFiled.id}/undo`).send({ reason: '' })).status).toBe(400);
    ok(await api.post(`${filings}/${septFiled.id}/undo`).send({ reason: 'Marked before the portal accepted it' }));
    expect(ok<Ledger>(await api.get(filings))[0].months.map((x) => x.month)).toEqual([august]);
    expect((await gstr3b(september)).itc.reclaimed.cgst).toBe('270.00');
    const audit = await asSystem(() => prisma.auditLog.findMany({ where: { companyId: ctx.companyId, entityType: 'GSTR3B_FILING' }, select: { action: true }, orderBy: { createdAt: 'asc' } }));
    expect(audit.map((a) => a.action)).toEqual(['CREATE', 'CREATE', 'DELETE']);
  });

  it('refuses a malformed month or filing id', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await activateBooks(app, ctx);
    const api = authed(app, ctx.token);
    // A body that fails validation still proves the route is there for a permitted user.
    expect((await api.post('/api/v1/accounting/gst-reports/gstr3b/filings').send({ month: 'bad' })).status).toBe(400);
    expect((await api.post('/api/v1/accounting/gst-reports/gstr3b/filings/not-a-uuid/undo').send({ reason: 'Because' })).status).toBe(400);
  });
});
