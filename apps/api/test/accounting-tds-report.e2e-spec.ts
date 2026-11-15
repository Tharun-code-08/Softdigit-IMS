import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Section = { id: string; code: string };
type Row = { documentType: string; documentNumber: string; supplierName: string; panKind: string; sectionCode: string; amount: string; taxedOnAdvance: string; taxable: string; rate: string; tds: string };
type Report = {
  period: { from: string; to: string };
  rows: Row[];
  sections: { sectionCode: string; documents: number; taxable: string; tds: string; suppliers: { supplierName: string; panKind: string; documents: number; taxable: string; tds: string }[] }[];
  totals: { documents: number; taxable: string; tds: string };
  payable: { opening: string; credited: string; debited: string; closing: string };
};

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * The TDS computation report (accounting roadmap slice 4.3c): every live bill and posted advance under a TDS section in
 * the period, what it paid or credited, what its TDS was worked out on and the TDS, totalled per section and supplier,
 * with the TDS Payable account's movement; filtered by section or supplier; and as CSV.
 */
describe('TDS computation report (e2e)', () => {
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

  it('lists bills and advances under each section with their TDS, per section and supplier, and TDS Payable', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const { sections } = ok<{ sections: Section[] }>(await api.get('/api/v1/accounting/tds'));
    const contractors = sections.find((s) => s.code === '194C')!;
    const professionals = sections.find((s) => s.code === '194J(b)')!;

    // A contractor company, a contractor with no PAN (194C) and a consultant company (194J(b)).
    await asSystem(() => prisma.supplier.update({ where: { id: ctx.supplierId }, data: { taxId: gstin('29AABCT1332L1Z'), tdsSectionId: contractors.id } }));
    const supplier = (name: string, sectionId: string, taxId: string | null) =>
      asSystem(() => prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `${name} ${uniqueCode('')}`, taxId, tdsSectionId: sectionId } }));
    const noPan = await supplier('Mason', contractors.id, null);
    const consultant = await supplier('Consultant', professionals.id, gstin('29AAFCC1234M1Z'));
    const bill = async (supplierId: string, unitCost: number) =>
      ok<{ id: string; billNumber: string }>(
        await api.post('/api/v1/supplier-bills').send({ supplierId, shopId: ctx.shopId, billDate: today, items: [{ description: 'Work', accountId: accounts.repairs_maintenance, quantity: 1, unitCost, gstRate: 18 }] }),
      );

    // The contractor's 60,000 advance deducts 1,200; its 40,000 bill is covered by that and deducts nothing.
    const advance = ok<{ entryNumber: string }>(
      await api.post('/api/v1/accounting/payment-entries').send({ paymentType: 'PAY', partyId: ctx.supplierId, shopId: ctx.shopId, method: 'Bank transfer', postingDate: today, amount: 60000 }),
    );
    const covered = await bill(ctx.supplierId, 40000);
    // No PAN: 35,000 is over 30,000, at 20% (7,000). The consultant's 60,000 passes 50,000 for the year: 10% (6,000).
    await bill(noPan.id, 35000);
    await bill(consultant.id, 60000);
    // 1,200 of TDS paid over to the government.
    const payOver = ok<{ id: string }>(
      await api.post('/api/v1/accounting/journal-entries').send({
        postingDate: today,
        remarks: 'TDS paid over (challan 281)',
        lines: [
          { accountId: accounts.tds_payable, debit: 1200, shopId: ctx.shopId },
          { accountId: accounts.cash, credit: 1200 },
        ],
      }),
    );
    ok(await api.post(`/api/v1/accounting/journal-entries/${payOver.id}/submit`).send({}));

    const report = ok<Report>(await api.get('/api/v1/accounting/tds/report'));
    expect(report.period.to).toBe(today);
    const byNumber = new Map(report.rows.map((r) => [r.documentNumber, r]));
    expect(byNumber.get(advance.entryNumber)).toMatchObject({ documentType: 'ADVANCE', sectionCode: '194C', amount: '60000.00', taxable: '60000.00', rate: '2', tds: '1200.00', panKind: 'OTHER' });
    expect(byNumber.get(covered.billNumber)).toMatchObject({ documentType: 'BILL', amount: '40000.00', taxedOnAdvance: '40000.00', taxable: '0.00', tds: '0.00' });
    expect(report.sections.map((s) => [s.sectionCode, s.documents, s.taxable, s.tds])).toEqual([
      ['194C', 3, '95000.00', '8200.00'],
      ['194J(b)', 1, '60000.00', '6000.00'],
    ]);
    const contractorTotals = report.sections[0].suppliers.map((s) => [s.panKind, s.documents, s.taxable, s.tds]).sort();
    expect(contractorTotals).toEqual([
      ['NO_PAN', 1, '35000.00', '7000.00'],
      ['OTHER', 2, '60000.00', '1200.00'],
    ]);
    expect(report.totals).toEqual({ documents: 4, taxable: '155000.00', tds: '14200.00' });
    // TDS Payable: 14,200 deducted, 1,200 paid over, 13,000 still to pay.
    expect(report.payable).toEqual({ accounts: expect.any(Array), opening: '0.00', credited: '14200.00', debited: '1200.00', closing: '13000.00' });

    // One section, or one supplier.
    const professional = ok<Report>(await api.get('/api/v1/accounting/tds/report').query({ sectionId: professionals.id }));
    expect([professional.rows.length, professional.totals.tds]).toEqual([1, '6000.00']);
    const contractor = ok<Report>(await api.get('/api/v1/accounting/tds/report').query({ supplierId: ctx.supplierId }));
    expect(contractor.rows.map((r) => r.documentType).sort()).toEqual(['ADVANCE', 'BILL']);

    // As CSV: a header and a line per document.
    const csv = await api.get('/api/v1/accounting/tds/report/csv');
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = csv.text.trimEnd().split('\n');
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain('"Taxed on advance"');
    expect(csv.text).toContain('"No PAN"');
  });
});
