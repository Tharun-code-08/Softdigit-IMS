import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { assessmentYearOf, fiscalYearOf, fiscalYearOfAssessmentYear, quarterOf } from '../src/modules/compliance/tds/tds-challans';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Bill = { id: string; billNumber: string; tdsAmount: string; tdsSectionId: string | null };
type Deduction = { documentType: string; documentId: string; documentNumber: string; tds: string; dueDate: string };
type Challan = {
  id: string;
  bsrCode: string;
  challanSerial: string;
  status: string;
  total: string;
  allocated: string;
  unallocated: string;
  interestDue: string;
  allocations: { id: string; documentId: string; tds: string; late: boolean }[];
  vouchers: { sourceEvent: string }[];
};
type Form26q = {
  deductor: { tan: string | null; pan: string | null };
  challans: { id: string; interestDue: string; unallocated: string }[];
  deductees: { documentId: string; tds: string; deposited: string; reason: string | null; challan: { bsrCode: string; challanSerial: string } | null }[];
  form16a: { supplierId: string; tds: string; certificate: { certificateNumber: string; issuedOn: string; sentOn: string | null } | null }[];
  warnings: string[];
  dueDate: string;
};
const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * TDS challans and Form 26Q (accounting roadmap 2, slice 9.5): TDS deducted on bills paid to the government on a
 * challan, posted (Dr TDS Payable, Cr the bank), matched to the deductions it paid, guarding the bills it paid, and the
 * quarter's Form 26Q data and Form 16A certificates.
 */
describe('TDS challans and Form 26Q (e2e)', () => {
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

  it('records TDS challans against the deductions they paid, and builds Form 26Q and Form 16A from them', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const [y, m] = today.split('-').map(Number);
    // The 10th and 15th of the month before last: TDS deducted then was due on the 7th of last month (30 April for March),
    // so a challan today is late. Both in one financial year, as a challan pays one year's TDS, whatever the month.
    const early = new Date(Date.UTC(y, m - 3, 10)).toISOString().slice(0, 10);
    const alsoEarly = new Date(Date.UTC(y, m - 3, 15)).toISOString().slice(0, 10);
    const sections = { contractors: '', professionals: '' };
    const contractor = { id: '' };
    let late: Bill = { id: '', billNumber: '', tdsAmount: '', tdsSectionId: null };
    let current: Bill = { id: '', billNumber: '', tdsAmount: '', tdsSectionId: null };
    const bill = async (supplierId: string, billDate: string, unitCost: number, accountId?: string) =>
      ok<Bill>(await api.post('/api/v1/supplier-bills').send({ supplierId, shopId: ctx.shopId, billDate, supplierInvoiceNumber: uniqueCode('INV'), items: [{ description: 'Works contract', ...(accountId ? { accountId } : {}), quantity: 10, unitCost }] }));

    const { accounts } = await activateBooks(app, ctx, {
      beforeActivate: async (chart) => {
        const { sections: list } = ok<{ sections: { id: string; code: string }[] }>(await api.get('/api/v1/accounting/tds'));
        sections.contractors = list.find((s) => s.code === '194C')!.id;
        sections.professionals = list.find((s) => s.code === '194J(b)')!.id;
        // A contractor company (its PAN from its GSTIN: 2% under 194C), billed twice before the books start: the
        // second takes the year past 1,00,000, so 2% of 1,45,000 less the 2,100 deducted.
        await asSystem(() => prisma.supplier.update({ where: { id: ctx.supplierId }, data: { taxId: gstin('29AABCT1332L1Z'), tdsSectionId: sections.contractors } }));
        contractor.id = ctx.supplierId;
        late = await bill(contractor.id, early, 10500);
        expect(late.tdsAmount).toBe('2100');
        current = await bill(contractor.id, alsoEarly, 4000, chart.misc_expenses);
        expect(current.tdsAmount).toBe('800');
      },
    });
    const bank = await asSystem(() => prisma.glAccount.findFirst({ where: { companyId: ctx.companyId, code: '1121' }, select: { id: true } }));

    // The company's TAN.
    refused(await api.patch('/api/v1/accounting/settings').send({ tan: 'BLR12345B' }), 400, 'TAN is four letters, five digits and a letter');
    ok(await api.patch('/api/v1/accounting/settings').send({ tan: 'blra12345b' }));
    expect(ok<{ tan: string | null }>(await api.get('/api/v1/accounting/status')).tan).toBe('BLRA12345B');

    // Today: a professional's fees under 194J(b) (10%).
    const consultant = await asSystem(() => prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Ravi Consulting ${uniqueCode('')}`, taxId: gstin('29AAFCR5432K1Z'), tdsSectionId: sections.professionals } }));
    const fees = await bill(consultant.id, today, 6000, accounts.legal_professional);
    expect(fees.tdsAmount).toBe('6000');

    // What is still to pay under 194C, oldest first, with when each was due.
    const unpaid = ok<Deduction[]>(await api.get('/api/v1/accounting/tds/challans/deductions').query({ sectionId: sections.contractors }));
    expect(unpaid.map((d) => [d.documentId, d.tds])).toEqual([
      [late.id, '2100.00'],
      [current.id, '800.00'],
    ]);

    // For the late bill's financial year: its assessment year is the next.
    const lateYear = Number(fiscalYearOf(early).slice(0, 4));
    const challan = { shopId: ctx.shopId, sectionId: sections.contractors, assessmentYear: `${lateYear + 1}-${String((lateYear + 2) % 100).padStart(2, '0')}`, bsrCode: '0510032', challanSerial: '00123', depositDate: today, tds: 2900, bankAccountId: bank!.id };
    refused(await api.post('/api/v1/accounting/tds/challans').send({ ...challan, bsrCode: '51003' }), 400, 'is not a BSR code');
    refused(await api.post('/api/v1/accounting/tds/challans').send({ ...challan, supplierBillIds: [fees.id] }), 400, "has no TDS under this challan's section");
    refused(await api.post('/api/v1/accounting/tds/challans').send({ ...challan, tds: 2000, supplierBillIds: [late.id, current.id] }), 400, 'more than the 2000.00 of TDS the challan paid');

    // Paid today: both deductions, late, with interest of 1.5% a month for three months on each: 95 (94.50) and 36.
    const paid = ok<Challan>(await api.post('/api/v1/accounting/tds/challans').send({ ...challan, supplierBillIds: [late.id, current.id] }));
    expect(paid).toMatchObject({ status: 'POSTED', total: '2900', allocated: '2900.00', unallocated: '0.00', interestDue: '131.00', vouchers: [{ sourceEvent: 'POST' }] });
    expect(paid.allocations.map((a) => [a.documentId, a.tds, a.late])).toEqual([
      [late.id, '2100.00', true],
      [current.id, '800.00', true],
    ]);
    // Dr TDS Payable, Cr the bank. TDS Payable held today's deduction (the professional's 6,000; the contractor's bills
    // were before the books started): 6,000 credit, less the 2,900 paid.
    expect(await accountBalance(app, ctx.companyId, bank!.id)).toBe('-2900.00');
    expect(await accountBalance(app, ctx.companyId, accounts.tds_payable)).toBe('-3100.00');
    refused(await api.post('/api/v1/accounting/tds/challans').send(challan), 409, 'is already recorded');
    expect(ok<Deduction[]>(await api.get('/api/v1/accounting/tds/challans/deductions').query({ sectionId: sections.contractors }))).toEqual([]);

    // A bill whose TDS a challan paid is not voided until it is taken off the challan.
    refused(await api.post(`/api/v1/supplier-bills/${current.id}/void`).send({ reason: 'Entered twice' }), 409, 'take it off the challan first');
    const allocation = paid.allocations.find((a) => a.documentId === current.id)!;
    expect(ok<Challan>(await api.delete(`/api/v1/accounting/tds/challans/${paid.id}/allocations/${allocation.id}`)).unallocated).toBe('800.00');
    ok(await api.post(`/api/v1/supplier-bills/${current.id}/void`).send({ reason: 'Entered twice' }));

    // Form 26Q for the late bill's quarter: the deductor, the deduction with its challan, and what to look at.
    const lateQuarter = { fiscalYear: fiscalYearOf(early), quarter: quarterOf(early) };
    const q = ok<Form26q>(await api.get('/api/v1/accounting/tds/26q').query(lateQuarter));
    expect(q.deductor).toEqual(expect.objectContaining({ tan: 'BLRA12345B', pan: 'AAACW1234K' }));
    expect(q.deductees.find((d) => d.documentId === late.id)).toMatchObject({ tds: '2100.00', deposited: '2100.00', reason: null, challan: { bsrCode: '0510032', challanSerial: '00123' } });
    expect(q.challans.find((c) => c.id === paid.id)).toMatchObject({ interestDue: '95.00', unallocated: '800.00' });
    expect(q.warnings).toEqual(expect.arrayContaining([expect.stringContaining('interest of ₹95.00 may be due'), expect.stringContaining('₹800.00 of TDS no deduction is matched to')]));
    // The professional's fees, today, are on no challan yet.
    const now = ok<Form26q>(await api.get('/api/v1/accounting/tds/26q').query({ fiscalYear: fiscalYearOf(today), quarter: quarterOf(today) }));
    expect(now.deductees.find((d) => d.documentId === fees.id)).toMatchObject({ tds: '6000.00', deposited: '0.00', challan: null });
    expect(now.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/deductions? with ₹[\d.]+ of TDS (is|are) on no challan/)]));
    const csv = await api.get('/api/v1/accounting/tds/26q/csv').query(lateQuarter);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('"AABCT1332L"');
    expect(csv.text).toContain('"0510032","00123"');

    // Form 16A issued to the contractor for that quarter.
    refused(await api.put('/api/v1/accounting/tds/16a').send({ supplierId: contractor.id, ...lateQuarter, certificateNumber: 'GH JK', issuedOn: today }), 400, 'Give the certificate number TRACES printed');
    ok(await api.put('/api/v1/accounting/tds/16a').send({ supplierId: contractor.id, ...lateQuarter, certificateNumber: 'ghjkltz', issuedOn: today, sentOn: today }));
    const withCertificate = ok<Form26q>(await api.get('/api/v1/accounting/tds/26q').query(lateQuarter));
    expect(withCertificate.form16a.find((f) => f.supplierId === contractor.id)).toMatchObject({ certificate: { certificateNumber: 'GHJKLTZ', issuedOn: today, sentOn: today } });

    // Voided: the voucher is reversed and the late bill's TDS is to pay again.
    refused(await api.post(`/api/v1/accounting/tds/challans/${paid.id}/void`).send({ reason: ' ' }), 400, 'Say why the challan is voided');
    const voided = ok<Challan>(await api.post(`/api/v1/accounting/tds/challans/${paid.id}/void`).send({ reason: 'Wrong serial number' }));
    expect(voided).toMatchObject({ status: 'VOID', allocations: [], vouchers: [{ sourceEvent: 'POST' }, { sourceEvent: 'REVERSE:POST' }] });
    expect(await accountBalance(app, ctx.companyId, bank!.id)).toBe('0.00');
    expect(ok<Deduction[]>(await api.get('/api/v1/accounting/tds/challans/deductions').query({ sectionId: sections.contractors })).map((d) => d.documentId)).toEqual([late.id]);
    // A void one does not stop the same challan being recorded again.
    ok<Challan>(await api.post('/api/v1/accounting/tds/challans').send({ ...challan, tds: 2100, interest: 95, supplierBillIds: [late.id] }));

    // An advance to the professional (10% of the year so far, less the 6,000 deducted), paid with the fees on another
    // challan; it is not cancelled while it is on the challan.
    const retainer = ok<{ id: string; tdsAmount: string }>(
      await api.post('/api/v1/accounting/payment-entries').send({ paymentType: 'PAY', partyId: consultant.id, shopId: ctx.shopId, method: 'Bank transfer', postingDate: today, amount: 20000 }),
    );
    expect(retainer.tdsAmount).toBe('2000');
    const fy = Number(fiscalYearOf(today).slice(0, 4));
    const fees194j = ok<Challan>(
      await api.post('/api/v1/accounting/tds/challans').send({ ...challan, sectionId: sections.professionals, assessmentYear: `${fy + 1}-${String((fy + 2) % 100).padStart(2, '0')}`, challanSerial: '00124', tds: 8000, supplierBillIds: [fees.id], paymentEntryIds: [retainer.id] }),
    );
    expect(fees194j).toMatchObject({ allocated: '8000.00', unallocated: '0.00' });
    refused(await api.post(`/api/v1/accounting/payment-entries/${retainer.id}/cancel`).send({ reason: 'Paid twice' }), 409, 'take it off the challan first');
  });

  it('matches deductions one at a time, keeps a challan to one assessment year, takes interest or a fee alone, and leaves challans to the whole company', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const fy = fiscalYearOf(today);
    const ay = assessmentYearOf(fy);
    const nextAy = assessmentYearOf(ay);
    let section = '';
    const { accounts } = await activateBooks(app, ctx, {
      beforeActivate: async () => {
        const { sections: list } = ok<{ sections: { id: string; code: string }[] }>(await api.get('/api/v1/accounting/tds'));
        section = list.find((s) => s.code === '194C')!.id;
        await asSystem(() => prisma.supplier.update({ where: { id: ctx.supplierId }, data: { taxId: gstin('29AABCT1332L1Z'), tdsSectionId: section } }));
      },
    });
    const bank = await asSystem(() => prisma.glAccount.findFirst({ where: { companyId: ctx.companyId, code: '1121' }, select: { id: true } }));
    const bill = async (unitCost: number) =>
      ok<Bill>(await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: uniqueCode('INV'), items: [{ description: 'Works contract', accountId: accounts.misc_expenses, quantity: 10, unitCost }] }));
    // 2% each, the year past 1,00,000 from the first: 2,100, then 2,000 and 800 more.
    const a = await bill(10500);
    const b = await bill(10000);
    const c = await bill(4000);
    expect([a.tdsAmount, b.tdsAmount, c.tdsAmount]).toEqual(['2100', '2000', '800']);
    const head = { shopId: ctx.shopId, sectionId: section, assessmentYear: ay, bsrCode: '0510032', depositDate: today, bankAccountId: bank!.id };
    const record = async (more: Record<string, unknown>) => ok<Challan>(await api.post('/api/v1/accounting/tds/challans').send({ ...head, ...more }));
    const detail = async (id: string) => ok<Challan>(await api.get(`/api/v1/accounting/tds/challans/${id}`));
    const unpaid = async (query: Record<string, string> = {}) => ok<Deduction[]>(await api.get('/api/v1/accounting/tds/challans/deductions').query({ sectionId: section, ...query })).map((d) => d.documentId);

    // Two matches on one challan at once: the second waits for the first and sees its TDS taken. 2,100 and 2,000 do not
    // both fit in 2,900.
    const x = await record({ challanSerial: '00201', tds: 2900 });
    const both = await Promise.all([a, b].map((d) => api.post(`/api/v1/accounting/tds/challans/${x.id}/allocations`).send({ supplierBillIds: [d.id] })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(JSON.stringify(both.find((r) => r.status === 400)!.body)).toContain('of TDS the challan paid');
    const onX = await detail(x.id);
    expect(onX.allocations).toHaveLength(1);
    const free = onX.allocations[0].documentId === a.id ? b : a;

    // A match racing a void: taken off with the rest, or refused; never left on a void challan.
    const y = await record({ challanSerial: '00202', tds: Number(free.tdsAmount) });
    const [matched, voided] = await Promise.all([
      api.post(`/api/v1/accounting/tds/challans/${y.id}/allocations`).send({ supplierBillIds: [free.id] }),
      api.post(`/api/v1/accounting/tds/challans/${y.id}/void`).send({ reason: 'Recorded twice' }),
    ]);
    expect(voided.status).toBe(200);
    expect([200, 400]).toContain(matched.status);
    expect(await detail(y.id)).toMatchObject({ status: 'VOID', allocations: [] });
    expect(await unpaid()).toEqual(expect.arrayContaining([free.id, c.id]));

    // A bill voided while it is being matched: the void sees the match and is refused, or the match sees the bill void.
    const z = await record({ challanSerial: '00203', tds: 800 });
    const [onZ, billVoid] = await Promise.all([
      api.post(`/api/v1/accounting/tds/challans/${z.id}/allocations`).send({ supplierBillIds: [c.id] }),
      api.post(`/api/v1/supplier-bills/${c.id}/void`).send({ reason: 'Entered twice' }),
    ]);
    const cNow = await asSystem(() => prisma.supplierBillHeader.findUniqueOrThrow({ where: { id: c.id }, select: { status: true } }));
    const zNow = await detail(z.id);
    if (onZ.status === 200) {
      expect([billVoid.status, cNow.status === 'VOID', zNow.allocations.map((al) => al.documentId)]).toEqual([409, false, [c.id]]);
    } else {
      expect([onZ.status, billVoid.status < 300, cNow.status, zNow.allocations]).toEqual([400, true, 'VOID', []]);
    }

    // A challan pays one assessment year's TDS: this year's deductions are not next year's, and are not offered for it.
    const w = await record({ assessmentYear: nextAy, challanSerial: '00204', tds: 2000 });
    refused(await api.post(`/api/v1/accounting/tds/challans/${w.id}/allocations`).send({ supplierBillIds: [free.id] }), 400, `was deducted in ${fy}, whose TDS is paid under assessment year ${ay}, not this challan's ${nextAy}`);
    expect(await unpaid({ assessmentYear: nextAy })).toEqual([]);
    expect(await unpaid({ assessmentYear: ay })).toContain(free.id);

    // Interest or a late fee alone pays no TDS: it says which quarter's return it is for, and Form 26Q lists it there.
    const quarter = quarterOf(today);
    const other = quarter === 1 ? 2 : 1;
    refused(await api.post('/api/v1/accounting/tds/challans').send({ ...head, challanSerial: '00205', tds: 0, fee: 1200 }), 400, `Say which quarter's return of ${fy} the interest or fee is for`);
    const fee = await record({ challanSerial: '00205', tds: 0, fee: 1200, quarter: other });
    expect(fee).toMatchObject({ total: '1200', allocated: '0.00', unallocated: '0.00', vouchers: [{ sourceEvent: 'POST' }] });
    // Dr Interest and Fees on Taxes, Cr the bank: nothing cleared from TDS Payable.
    expect(await accountBalance(app, ctx.companyId, accounts.tax_interest_fees)).toBe('1200.00');
    const listed = async (fiscalYear: string, q: number) => ok<Form26q>(await api.get('/api/v1/accounting/tds/26q').query({ fiscalYear, quarter: q })).challans.map((ch) => ch.id);
    expect(await listed(fy, other)).toContain(fee.id);
    expect(await listed(fy, quarter)).not.toContain(fee.id);
    // Matched to nothing, a challan is listed by its date in its own assessment year's quarters, not this year's.
    expect(await listed(fy, quarter)).not.toContain(w.id);
    expect(await listed(fiscalYearOfAssessmentYear(nextAy), 1)).toContain(w.id);
    // One paying this quarter's deduction is listed with it.
    expect(await listed(fy, quarter)).toContain(x.id);

    // Challans are the company's: a clerk of another shop, given the tax permissions, reads and matches them, but cannot
    // void one posted in this shop's books, nor record one there.
    const otherShop = await asSystem(() =>
      prisma.shop.create({ data: { companyId: ctx.companyId, shopNumber: uniqueCode('S2').slice(0, 20), shopName: 'Second shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `second-${Date.now()}@e2e.local` } }),
    );
    const password = 'E2eUser@123';
    const clerkEmail = `tds-clerk-${Date.now()}@e2e.local`;
    await asSystem(async () => {
      // A shop-scoped role (SALES), given the tax permissions in this company.
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
      const permissions = [...(Array.isArray(role.permissions) ? (role.permissions as string[]) : []), 'accounting:read', 'accounting:tax', 'accounting:report'];
      await prisma.systemSetting.upsert({ where: { key: rolePermissionsKey(ctx.companyId) }, create: { key: rolePermissionsKey(ctx.companyId), value: { SALES: permissions } }, update: { value: { SALES: permissions } } });
      await prisma.user.create({ data: { name: 'Second shop clerk', email: clerkEmail, passwordHash: await bcrypt.hash(password, 4), roleId: role.id, shopId: otherShop.id, isActive: true } });
    });
    const clerk = authed(app, (await login(app, clerkEmail, password)).accessToken);
    expect(ok<Challan[]>(await clerk.get('/api/v1/accounting/tds/challans')).map((ch) => ch.id)).toContain(x.id);
    expect((await detail(x.id)).allocations).toHaveLength(1);
    const takenOff = ok<Challan>(await clerk.delete(`/api/v1/accounting/tds/challans/${x.id}/allocations/${onX.allocations[0].id}`));
    expect(takenOff.allocations).toEqual([]);
    expect(ok<Challan>(await clerk.post(`/api/v1/accounting/tds/challans/${x.id}/allocations`).send({ supplierBillIds: [onX.allocations[0].documentId] })).allocations).toHaveLength(1);
    expect(ok<Challan>(await clerk.get(`/api/v1/accounting/tds/challans/${x.id}`)).id).toBe(x.id);
    refused(await clerk.post(`/api/v1/accounting/tds/challans/${x.id}/void`).send({ reason: 'Not ours' }), 403, 'Shop scope mismatch');
    refused(await clerk.post('/api/v1/accounting/tds/challans').send({ ...head, challanSerial: '00206', tds: 100 }), 403, 'Shop scope mismatch');
  });
});
