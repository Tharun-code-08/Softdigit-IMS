import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Bill = { id: string; status: string; totalValue: string; tdsSectionId: string | null; tdsCertificateId: string | null; tdsBase: string; tdsRate: string; tdsAmount: string };
type Section = { id: string; code: string };

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * TDS on supplier bills (accounting roadmap slice 4.3a). Books set up with the standard sections; a supplier's bills
 * deduct under its section once a bill passes the single-bill threshold or the year passes the yearly threshold
 * (catching up on earlier bills), at the rate for its PAN (or the no-PAN rate), or a lower deduction certificate's.
 * The TDS posts to TDS Payable and the supplier is owed the rest, which settles the bill.
 */
describe('TDS on supplier bills (e2e)', () => {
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

  it('deducts TDS under the supplier section past its thresholds, posts it, and owes the supplier the rest', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const bal = (key: string) => accountBalance(app, ctx.companyId, accounts[key]);

    // Books set-up added the standard sections.
    const { sections } = ok<{ sections: Section[] }>(await api.get('/api/v1/accounting/tds'));
    expect(sections.map((s) => s.code)).toEqual(['194C', '194H', '194I(a)', '194I(b)', '194J(a)', '194J(b)', '194Q']);
    const contractors = sections.find((s) => s.code === '194C')!;
    const professionals = sections.find((s) => s.code === '194J(b)')!;

    // A contractor company (its PAN from its GSTIN: a company, so 2%) deducting under 194C.
    await asSystem(() => prisma.supplier.update({ where: { id: ctx.supplierId }, data: { taxId: gstin('29AABCT1332L1Z') } }));
    ok(await api.patch(`/api/v1/suppliers/${ctx.supplierId}`).send({ tdsSectionId: contractors.id }));
    const createBill = async (supplierId: string, unitCost: number, extra: Record<string, unknown> = {}) =>
      ok<Bill>(
        await api.post('/api/v1/supplier-bills').send({
          supplierId,
          shopId: ctx.shopId,
          billDate: today,
          items: [{ description: 'Civil work', accountId: accounts.repairs_maintenance, quantity: 1, unitCost, gstRate: 18 }],
          ...extra,
        }),
      );

    // Two bills of 25,000: under both thresholds, so nothing is deducted (but they count towards the year).
    const first = await createBill(ctx.supplierId, 25000);
    expect(first).toMatchObject({ tdsSectionId: contractors.id, tdsBase: '25000', tdsAmount: '0' });
    await createBill(ctx.supplierId, 25000);
    expect(await bal('tds_payable')).toBe('0.00');

    // A third of 60,000 takes the year past 1,00,000: 2% on the year so far, 2,200 (1,000 of it on the earlier bills).
    const third = await createBill(ctx.supplierId, 60000);
    expect(third).toMatchObject({ tdsBase: '60000', tdsRate: '2', tdsAmount: '2200', totalValue: '70800', status: 'ISSUED' });
    expect(await bal('tds_payable')).toBe('-2200.00');

    // The supplier is owed 70,800 less 2,200: paying 68,600 settles the bill; more is refused.
    const over = await api.post('/api/v1/supplier-payments').send({ supplierBillId: third.id, amount: 68601, paymentDate: today, method: 'BANK' });
    expect(over.status).toBe(400);
    ok(await api.post('/api/v1/supplier-payments').send({ supplierBillId: third.id, amount: 68600, paymentDate: today, method: 'BANK' }));
    const paid = await asSystem(() => prisma.supplierBillHeader.findUniqueOrThrow({ where: { id: third.id }, select: { status: true } }));
    expect(paid.status).toBe('PAID');

    // A lower deduction certificate: 0.5% on the next 1,00,000.
    ok(
      await api.post('/api/v1/accounting/tds/certificates').send({
        supplierId: ctx.supplierId,
        sectionId: contractors.id,
        certificateNumber: uniqueCode('LDC'),
        rate: 0.5,
        limitAmount: 100000,
        validFrom: today,
        validTo: today,
      }),
    );
    const certified = await createBill(ctx.supplierId, 40000);
    expect(certified).toMatchObject({ tdsRate: '0.5', tdsAmount: '200' });
    expect(certified.tdsCertificateId).toEqual(expect.any(String));

    // A bill told to skip TDS deducts none.
    const skipped = await createBill(ctx.supplierId, 40000, { skipTds: true });
    expect([skipped.tdsSectionId, skipped.tdsAmount]).toEqual([null, '0']);

    // A consultant with no PAN under 194J(b): past its 50,000 a year, at the no-PAN 20%.
    const consultant = await asSystem(() =>
      prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Consultant ${uniqueCode('')}`, tdsSectionId: professionals.id } }),
    );
    const fees = await createBill(consultant.id, 60000);
    expect(fees).toMatchObject({ tdsRate: '20', tdsAmount: '12000' });

    // TDS Payable holds what was deducted; the statement shows each deduction; the books balance and payables agree.
    expect(await bal('tds_payable')).toBe('-14400.00');
    const statement = ok<{ entries: { type: string; credit: number }[] }>(await api.get(`/api/v1/statements/suppliers/${ctx.supplierId}`).query({ shop_id: ctx.shopId }));
    expect(statement.entries.filter((e) => e.type === 'TDS').map((e) => e.credit).sort((a, b) => a - b)).toEqual([200, 2200]);
    const health = ok<{ checks: { key: string; ok: boolean }[] }>(await api.post('/api/v1/accounting/health/run'));
    expect(health.checks.find((c) => c.key === 'payables_match')?.ok).toBe(true);
    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);

    // A posted bill keeps its TDS; its PDF shows it.
    await expect(asSystem(() => prisma.supplierBillHeader.update({ where: { id: third.id }, data: { tdsAmount: 0 } }))).rejects.toThrow(/tds_amount/);
    expect((await api.get(`/api/v1/documents/supplier-bill/${third.id}/pdf`)).status).toBe(200);
  });
});
