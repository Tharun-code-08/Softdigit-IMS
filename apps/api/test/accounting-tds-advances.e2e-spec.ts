import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Section = { id: string; code: string };
type Entry = {
  id: string;
  entryNumber: string;
  status: string;
  accountId: string;
  approvalId: string | null;
  tdsSectionId: string | null;
  tdsBase: string;
  tdsRate: string;
  tdsAmount: string;
  tdsSectionCode: string | null;
  paidOut: string;
  unallocated: string;
};
type Bill = { id: string; status: string; totalValue: string; tdsSectionId: string | null; tdsBase: string; tdsAdvanceBase: string; tdsAmount: string };

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * TDS on advance payments (accounting roadmap slice 4.3b). An advance to a supplier under a TDS section deducts TDS
 * when it is paid: the supplier is credited with the whole amount, the bank pays out the rest and TDS Payable takes
 * the TDS. A later bill does not deduct again on what the advance was taxed on, and settling it with the advance
 * leaves the books and the supplier's statement in step. An advance whose taxed base a bill relied on cannot be
 * cancelled until that bill is voided. An entry waiting for approval works its TDS out when it posts.
 */
describe('TDS on advance payments (e2e)', () => {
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

  const PASSWORD = 'E2eUser@123';
  async function addAccountant(ctx: WorkflowContext) {
    const user = await asSystem(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ACCOUNTANT } });
      return prisma.user.create({
        data: { name: 'Accountant', email: `tds-acct-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId: ctx.shopId, isActive: true },
      });
    });
    return { user, api: authed(app, (await login(app, user.email, PASSWORD)).accessToken) };
  }

  it('deducts TDS on an advance, not again on the bills it covers, and keeps the books and the statement in step', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const bal = (key: string) => accountBalance(app, ctx.companyId, accounts[key]);
    const { sections } = ok<{ sections: Section[] }>(await api.get('/api/v1/accounting/tds'));
    const contractors = sections.find((s) => s.code === '194C')!;
    const professionals = sections.find((s) => s.code === '194J(b)')!;

    // A contractor company (its PAN from its GSTIN: a company, so 2%) deducting under 194C.
    await asSystem(() => prisma.supplier.update({ where: { id: ctx.supplierId }, data: { taxId: gstin('29AABCT1332L1Z') } }));
    ok(await api.patch(`/api/v1/suppliers/${ctx.supplierId}`).send({ tdsSectionId: contractors.id }));
    const pay = (body: Record<string, unknown>) =>
      api.post('/api/v1/accounting/payment-entries').send({ paymentType: 'PAY', partyId: ctx.supplierId, shopId: ctx.shopId, method: 'Bank transfer', postingDate: today, ...body });
    const createBill = async (supplierId: string, unitCost: number) =>
      ok<Bill>(
        await api.post('/api/v1/supplier-bills').send({
          supplierId,
          shopId: ctx.shopId,
          billDate: today,
          items: [{ description: 'Civil work', accountId: accounts.repairs_maintenance, quantity: 1, unitCost, gstRate: 18 }],
        }),
      );

    // The payment form's preview: an advance of 60,000 is over 30,000, so 2%.
    expect(ok(await api.post('/api/v1/accounting/tds/preview').send({ supplierId: ctx.supplierId, base: 60000 }))).toMatchObject({ sectionCode: '194C', rate: '2', amount: '1200.00' });

    // The advance: the supplier is credited 60,000, the bank pays out 58,800 and TDS Payable takes 1,200.
    const advance = ok<Entry>(await pay({ amount: 60000 }));
    expect(advance).toMatchObject({ status: 'SUBMITTED', tdsSectionId: contractors.id, tdsBase: '60000', tdsRate: '2', tdsAmount: '1200', tdsSectionCode: '194C', paidOut: '58800.00', unallocated: '60000.00' });
    expect(await accountBalance(app, ctx.companyId, advance.accountId)).toBe('-58800.00');
    expect(await bal('tds_payable')).toBe('-1200.00');
    expect(await bal('creditors')).toBe('60000.00');

    // A bill of 50,000 (+GST) is covered by what the advance was taxed on: it deducts nothing, and the advance settles it.
    const first = await createBill(ctx.supplierId, 50000);
    expect(first).toMatchObject({ tdsSectionId: contractors.id, tdsBase: '50000', tdsAdvanceBase: '50000', tdsAmount: '0', totalValue: '59000' });
    ok(await api.post(`/api/v1/accounting/payment-entries/${advance.id}/allocations`).send({ allocations: [{ documentType: 'SUPPLIER_BILL', documentId: first.id, amount: 59000 }] }));

    // A bill of 40,000 has 10,000 of the advance's base left to cover: over 30,000, so 2% on the other 30,000.
    const second = await createBill(ctx.supplierId, 40000);
    expect(second).toMatchObject({ tdsBase: '40000', tdsAdvanceBase: '10000', tdsAmount: '600', totalValue: '47200' });
    ok(await api.post(`/api/v1/accounting/payment-entries/${advance.id}/allocations`).send({ allocations: [{ documentType: 'SUPPLIER_BILL', documentId: second.id, amount: 1000 }] }));
    // The rest is paid against the bill: settling a bill that deducted its own TDS deducts none.
    const rest = ok<Entry>(await pay({ amount: 45600, allocations: [{ documentType: 'SUPPLIER_BILL', documentId: second.id, amount: 45600 }] }));
    expect(rest).toMatchObject({ tdsSectionId: null, tdsAmount: '0', paidOut: '45600.00', unallocated: '0.00' });
    const settled = await asSystem(() => prisma.supplierBillHeader.findMany({ where: { id: { in: [first.id, second.id] } }, select: { status: true } }));
    expect(settled.map((b) => b.status)).toEqual(['PAID', 'PAID']);

    // The books: TDS Payable holds both deductions and the supplier is owed nothing. The statement shows the bank's
    // payment and the TDS on the advance separately, and closes at nothing.
    expect(await bal('tds_payable')).toBe('-1800.00');
    expect(await bal('creditors')).toBe('0.00');
    const statement = ok<{ entries: { type: string; reference: string; credit: number }[]; closingBalance: number }>(
      await api.get(`/api/v1/statements/suppliers/${ctx.supplierId}`).query({ shop_id: ctx.shopId }),
    );
    expect(statement.entries.find((e) => e.type === 'PAYMENT' && e.reference === advance.entryNumber)?.credit).toBe(58800);
    expect(statement.entries.filter((e) => e.type === 'TDS').map((e) => e.credit).sort((a, b) => a - b)).toEqual([600, 1200]);
    expect(statement.closingBalance).toBe(0);

    // Cancelling an advance that a bill counted as already taxed is refused until the bill is voided.
    const consultant = await asSystem(() =>
      prisma.supplier.create({
        data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Consultant ${uniqueCode('')}`, taxId: gstin('29AAFCC1234M1Z'), tdsSectionId: professionals.id },
      }),
    );
    // Past 50,000 for the year at once: 10% (6,000).
    const retainer = ok<Entry>(await pay({ partyId: consultant.id, amount: 60000 }));
    expect(retainer).toMatchObject({ tdsAmount: '6000', paidOut: '54000.00' });
    const fees = await createBill(consultant.id, 20000);
    expect(fees).toMatchObject({ tdsAdvanceBase: '20000', tdsAmount: '0' });
    const refused = await api.post(`/api/v1/accounting/payment-entries/${retainer.id}/cancel`).send({ reason: 'Paid twice' });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('void those bills');
    ok(await api.post(`/api/v1/supplier-bills/${fees.id}/void`).send({ reason: 'Raised against the wrong advance' }));
    ok(await api.post(`/api/v1/accounting/payment-entries/${retainer.id}/cancel`).send({ reason: 'Paid twice' }));
    expect(await bal('tds_payable')).toBe('-1800.00');

    // At or above the approval threshold the advance waits; its TDS is worked out when it posts. The year so far
    // (60,000 advanced, 30,000 billed beyond it) and this 1,50,000 pass 1,00,000: 2% of 2,40,000 less the 1,800 deducted.
    await api.patch('/api/v1/accounting/settings').send({ paymentApprovalThreshold: 100000 }).expect(200);
    const accountant = await addAccountant(ctx);
    const pending = ok<Entry>(await pay({ amount: 150000, approverId: accountant.user.id }));
    expect(pending).toMatchObject({ status: 'PENDING_APPROVAL', tdsBase: '150000', tdsAmount: '0' });
    await accountant.api.post(`/api/v1/approvals/${pending.approvalId}/approve`).send({}).expect(200);
    const approved = ok<Entry>(await api.get(`/api/v1/accounting/payment-entries/${pending.id}`));
    expect(approved).toMatchObject({ status: 'SUBMITTED', tdsAmount: '3000', paidOut: '147000.00' });
    expect(await bal('tds_payable')).toBe('-4800.00');

    // Payables agree with the open bills less the advances, and the trial balance balances.
    const health = ok<{ checks: { key: string; ok: boolean }[] }>(await api.post('/api/v1/accounting/health/run'));
    expect(health.checks.find((c) => c.key === 'payables_match')?.ok).toBe(true);
    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);

    // A posted advance keeps its TDS.
    await expect(asSystem(() => prisma.paymentEntry.update({ where: { id: advance.id }, data: { tdsAmount: 0 } }))).rejects.toThrow(/tds_amount/);
  });
});
