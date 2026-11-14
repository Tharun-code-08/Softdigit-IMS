import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Entry = { id: string; entryNumber: string; status: string; totalDebit: string; voucherId: string | null; reversalVoucherId: string | null; approvalId: string | null; rejectionReason: string | null };
type TrialBalance = { rows: { code: string; period: { debit: string; credit: string }; closing: { debit: string; credit: string } }[]; totals: { period: { debit: string; credit: string } }; balanced: boolean };
type Ledger = { openingBalance: string; closingBalance: string; lines: { reference: string | null; debit: string; credit: string; balance: string }[] };

/**
 * Journal entries (accounting roadmap slice 1.4): drafts, posting to the
 * ledger, cancelling by reversal, approval above a threshold by someone else,
 * and the trial balance and general ledger that read the result.
 */
describe('Journal entries and ledger reports (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const PASSWORD = 'E2eUser@123';
  async function addUser(ctx: WorkflowContext, role: RoleName, tag: string) {
    const user = await TenantContext.runWithSystemAccess(async () => {
      const row = await prisma.role.findFirstOrThrow({ where: { name: role } });
      return prisma.user.create({
        data: { name: `${role} ${tag}`, email: `je-${tag}-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: row.id, shopId: ctx.shopId, isActive: true },
      });
    });
    return { user, api: authed(app, (await login(app, user.email, PASSWORD)).accessToken) };
  }

  it('drafts, posts, reports, cancels, and routes large entries to another person for approval', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    const api = authed(app, ctx.token);
    await api.post('/api/v1/accounting/setup').send({}).expect(201);
    const accounts = unwrap<{ id: string; templateKey: string | null }[]>((await api.get('/api/v1/accounting/accounts').expect(200)).body);
    const acc = Object.fromEntries(accounts.filter((a) => a.templateKey).map((a) => [a.templateKey!, a.id]));
    const status = unwrap<{ currentFiscalYear: { label: string; start: string } }>((await api.get('/api/v1/accounting/status').expect(200)).body);
    const day = status.currentFiscalYear.start.slice(0, 8) + '15'; // mid first month of the fiscal year
    const vouchers = () => TenantContext.runWithSystemAccess(() => prisma.glVoucher.count({ where: { companyId: ctx.companyId } }));

    // A draft is numbered in the fiscal year's JV series and posts nothing.
    const rent = (amount: number) => ({
      postingDate: day,
      remarks: 'Shop rent',
      lines: [
        { accountId: acc.office_rent, debit: amount, shopId: ctx.shopId },
        { accountId: acc.cash, credit: amount },
      ],
    });
    let entry = unwrap<Entry>((await api.post('/api/v1/accounting/journal-entries').send(rent(5000)).expect(201)).body);
    expect(entry.entryNumber).toBe(`JV-${status.currentFiscalYear.label}-00001`);
    expect(entry.status).toBe('DRAFT');
    expect(await vouchers()).toBe(0);
    entry = unwrap<Entry>((await api.put(`/api/v1/accounting/journal-entries/${entry.id}`).send(rent(6000)).expect(200)).body);
    expect(entry.totalDebit).toBe('6000');

    // Refusals: unbalanced, an expense without a shop, a receivable without its customer.
    expect((await api.post('/api/v1/accounting/journal-entries').send({ ...rent(1), lines: [{ accountId: acc.office_rent, debit: 2, shopId: ctx.shopId }, { accountId: acc.cash, credit: 1 }] })).status).toBe(400);
    expect((await api.post('/api/v1/accounting/journal-entries').send({ ...rent(1), lines: [{ accountId: acc.office_rent, debit: 1 }, { accountId: acc.cash, credit: 1 }] })).status).toBe(400);
    expect(
      (await api.post('/api/v1/accounting/journal-entries').send({ ...rent(1), lines: [{ accountId: acc.debtors, debit: 1, shopId: ctx.shopId }, { accountId: acc.sales, credit: 1, shopId: ctx.shopId }] })).status,
    ).toBe(400);

    // Submitting (no threshold set) posts it.
    entry = unwrap<Entry>((await api.post(`/api/v1/accounting/journal-entries/${entry.id}/submit`).send({}).expect(201)).body);
    expect(entry.status).toBe('POSTED');
    expect(entry.voucherId).toBeTruthy();
    expect(await vouchers()).toBe(1);
    expect((await api.put(`/api/v1/accounting/journal-entries/${entry.id}`).send(rent(1))).status).toBe(409);
    expect((await api.delete(`/api/v1/accounting/journal-entries/${entry.id}`)).status).toBe(409);

    let tb = unwrap<TrialBalance>((await api.get(`/api/v1/accounting/reports/trial-balance?from=${status.currentFiscalYear.start}`).expect(200)).body);
    expect(tb.balanced).toBe(true);
    expect(tb.rows.find((r) => r.code === '5202')).toMatchObject({ period: { debit: '6000.00', credit: '0.00' }, closing: { debit: '6000.00', credit: '0.00' } });
    expect(tb.rows.find((r) => r.code === '1131')).toMatchObject({ closing: { debit: '0.00', credit: '6000.00' } });
    let cash = unwrap<Ledger>((await api.get(`/api/v1/accounting/reports/general-ledger?accountId=${acc.cash}&from=${status.currentFiscalYear.start}`).expect(200)).body);
    expect(cash).toMatchObject({ openingBalance: '0.00', closingBalance: '-6000.00' });
    expect(cash.lines).toEqual([expect.objectContaining({ reference: entry.entryNumber, credit: '6000.00', balance: '-6000.00' })]);

    // Cancelling posts the reversal; the accounts net back to zero.
    entry = unwrap<Entry>((await api.post(`/api/v1/accounting/journal-entries/${entry.id}/cancel`).send({ reason: 'Paid twice' }).expect(201)).body);
    expect(entry.status).toBe('CANCELLED');
    expect(entry.reversalVoucherId).toBeTruthy();
    tb = unwrap<TrialBalance>((await api.get(`/api/v1/accounting/reports/trial-balance?from=${status.currentFiscalYear.start}`).expect(200)).body);
    expect(tb.balanced).toBe(true);
    expect(tb.rows.find((r) => r.code === '5202')?.closing).toEqual({ debit: '0.00', credit: '0.00' });
    cash = unwrap<Ledger>((await api.get(`/api/v1/accounting/reports/general-ledger?accountId=${acc.cash}&from=${status.currentFiscalYear.start}`).expect(200)).body);
    expect(cash.lines).toHaveLength(2);
    expect(cash.closingBalance).toBe('0.00');

    // Above the threshold, a different person with accounting:approve must approve.
    await api.patch('/api/v1/accounting/settings').send({ journalApprovalThreshold: 10000 }).expect(200);
    const sale = {
      postingDate: day,
      remarks: 'Credit sale',
      lines: [
        { accountId: acc.debtors, debit: 15000, shopId: ctx.shopId, partyType: 'CUSTOMER', partyId: ctx.customerId },
        { accountId: acc.sales, credit: 15000, shopId: ctx.shopId },
      ],
    };
    const big = unwrap<Entry>((await api.post('/api/v1/accounting/journal-entries').send(sale).expect(201)).body);
    expect((await api.post(`/api/v1/accounting/journal-entries/${big.id}/submit`).send({})).status).toBe(400);
    expect((await api.post(`/api/v1/accounting/journal-entries/${big.id}/submit`).send({ approverId: ctx.user.id })).status).toBe(400);
    const staff = await addUser(ctx, RoleName.WAREHOUSE_STAFF, 'staff');
    expect((await api.post(`/api/v1/accounting/journal-entries/${big.id}/submit`).send({ approverId: staff.user.id })).status).toBe(400);
    const accountant = await addUser(ctx, RoleName.ACCOUNTANT, 'acct');
    // The approver picker lists who holds accounting:approve, never the caller or a warehouse user.
    const approvers = unwrap<{ id: string; role: string }[]>((await api.get('/api/v1/accounting/journal-entries/approvers').expect(200)).body);
    expect(approvers.map((a) => a.id)).toContain(accountant.user.id);
    expect(approvers.map((a) => a.id)).not.toContain(staff.user.id);
    expect(approvers.map((a) => a.id)).not.toContain(ctx.user.id);
    const pending = unwrap<Entry>((await api.post(`/api/v1/accounting/journal-entries/${big.id}/submit`).send({ approverId: accountant.user.id }).expect(201)).body);
    expect(pending.status).toBe('PENDING_APPROVAL');
    expect(await vouchers()).toBe(2); // the rent voucher and its reversal; nothing posted yet for the sale

    await accountant.api.post(`/api/v1/approvals/${pending.approvalId}/approve`).send({}).expect(200);
    const approved = unwrap<Entry>((await api.get(`/api/v1/accounting/journal-entries/${big.id}`).expect(200)).body);
    expect(approved.status).toBe('POSTED');
    expect(await vouchers()).toBe(3);

    // Rejection sends it back to draft with the reason.
    const another = unwrap<Entry>((await api.post('/api/v1/accounting/journal-entries').send(sale).expect(201)).body);
    const waiting = unwrap<Entry>((await api.post(`/api/v1/accounting/journal-entries/${another.id}/submit`).send({ approverId: accountant.user.id }).expect(201)).body);
    await accountant.api.post(`/api/v1/approvals/${waiting.approvalId}/reject`).send({ rejectionReason: 'Wrong customer' }).expect(200);
    const rejected = unwrap<Entry>((await api.get(`/api/v1/accounting/journal-entries/${another.id}`).expect(200)).body);
    expect(rejected).toMatchObject({ status: 'DRAFT', rejectionReason: 'Wrong customer' });
    expect(await vouchers()).toBe(3);

    // Reading journals needs accounting:read; reports need accounting:report.
    expect((await staff.api.get('/api/v1/accounting/journal-entries')).status).toBe(403);
    expect((await staff.api.get('/api/v1/accounting/reports/trial-balance')).status).toBe(403);
    expect((await accountant.api.get('/api/v1/accounting/reports/trial-balance')).status).toBe(200);
  });
});
