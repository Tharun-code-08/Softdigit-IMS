import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Preview = { balance: string; dimensions: number; references: Record<string, number>; blockers: string[]; canMerge: boolean; mergeDate: string };
type Merged = { id: string; balance: string; voucherId: string | null; references: Record<string, number> };

/**
 * Account merge (accounting roadmap slice 8.2c): an account folded into another. Its balance moves by a voucher dated
 * today (by shop and cost center), its set-up is pointed at the other account, and it is frozen.
 */
describe('Account merge (e2e)', () => {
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
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('moves the balance, repoints the set-up, freezes the old account, and refuses what cannot be merged', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const chart = ok<{ id: string; code: string; parentId: string | null }[]>(await api.get('/api/v1/accounting/accounts'));
    const bank = chart.find((a) => a.code === '1121')!.id;
    const overheads = chart.find((a) => a.id === accounts.office_rent)!.parentId!;
    // Two courier accounts kept by mistake.
    const oldAcc = ok<{ id: string }>(await api.post('/api/v1/accounting/accounts').send({ parentId: overheads, code: '5240', name: 'Courier charges', accountType: 'EXPENSE_ACCOUNT' })).id;
    const newAcc = ok<{ id: string }>(await api.post('/api/v1/accounting/accounts').send({ parentId: overheads, code: '5241', name: 'Courier and postage', accountType: 'EXPENSE_ACCOUNT' })).id;
    const centers = ok<{ id: string; parentId: string | null }[]>(await api.get('/api/v1/accounting/cost-centers'));
    const top = centers.find((c) => !c.parentId)!;
    const office = ok<{ id: string }>(await api.post('/api/v1/accounting/cost-centers').send({ parentId: top.id, code: 'HO', name: 'Head office' })).id;

    const journal = async (lines: Record<string, unknown>[], submit = true) => {
      const draft = ok<{ id: string }>(await api.post('/api/v1/accounting/journal-entries').send({ remarks: 'Merge test', lines }));
      if (submit) ok(await api.post(`/api/v1/accounting/journal-entries/${draft.id}/submit`).send({}));
      return draft.id;
    };
    await journal([{ accountId: oldAcc, debit: 1000, shopId: ctx.shopId }, { accountId: bank, credit: 1000 }]);
    await journal([{ accountId: oldAcc, debit: 250, shopId: ctx.shopId, costCenterId: office }, { accountId: bank, credit: 250 }]);
    await journal([{ accountId: newAcc, debit: 500, shopId: ctx.shopId }, { accountId: bank, credit: 500 }]);

    // Set-up that posts to the old account: a bank rule, a budget with both, a recurring journal, a custom statement
    // row with both, and an asset category charging depreciation to it.
    ok(await api.post('/api/v1/accounting/bank-rules').send({ name: 'Courier', matchText: 'COURIER', action: 'JOURNAL', accountId: oldAcc, shopId: ctx.shopId }));
    const fy = ok<{ id: string; startDate: string; endDate: string }[]>(await api.get('/api/v1/accounting/fiscal-years')).find((f) => f.startDate.slice(0, 10) <= today && today <= f.endDate.slice(0, 10))!;
    const budget = ok<{ id: string }>(await api.post('/api/v1/accounting/budgets').send({ fiscalYearId: fy.id, costCenterId: top.id, annualAction: 'WARN', monthlyAction: 'IGNORE', accounts: [{ accountId: oldAcc, amount: 5000 }, { accountId: newAcc, amount: 2000 }] }));
    ok(await api.post(`/api/v1/accounting/budgets/${budget.id}/activate`).send({}));
    ok(await api.post('/api/v1/accounting/recurring-journals').send({ name: 'Courier retainer', frequency: 'MONTHLY', startDate: today, postAutomatically: false, lines: [{ accountId: oldAcc, debit: 100, shopId: ctx.shopId }, { accountId: bank, credit: 100 }] }));
    const statement = ok<{ id: string }>(await api.post('/api/v1/accounting/statement-templates').send({ name: 'Courier', rows: [{ kind: 'ACCOUNTS', label: 'Courier', code: 'C', accountIds: [oldAcc, newAcc] }] }));
    ok(await api.post('/api/v1/accounting/asset-categories').send({ name: 'Courier vans', assetAccountId: chart.find((a) => a.code === '1203')?.id ?? accounts.furniture, accumulatedDepreciationAccountId: accounts.accumulated_depreciation, depreciationAccountId: oldAcc, usefulLifeMonths: 60 }));

    // A journal not yet posted uses it: the merge waits.
    const draft = await journal([{ accountId: oldAcc, debit: 100, shopId: ctx.shopId }, { accountId: bank, credit: 100 }], false);
    const blocked = ok<Preview>(await api.get(`/api/v1/accounting/account-merges/preview?sourceAccountId=${oldAcc}&targetAccountId=${newAcc}`));
    expect(blocked.canMerge).toBe(false);
    expect(blocked.blockers.join(' ')).toMatch(/journals not yet posted use it/);
    ok(await api.post(`/api/v1/accounting/journal-entries/${draft}/submit`).send({}));

    // The preview: 1,350 to move in two dimensions, and what will be repointed.
    const preview = ok<Preview>(await api.get(`/api/v1/accounting/account-merges/preview?sourceAccountId=${oldAcc}&targetAccountId=${newAcc}`));
    expect([preview.canMerge, preview.blockers, preview.balance, preview.dimensions, preview.mergeDate]).toEqual([true, [], '1350.00', 2, today]);
    expect(preview.references).toMatchObject({ assetCategories: 1, bankRules: 1, budgetLines: 1, recurringJournalLines: 1, statementRows: 1, modesOfPayment: 0, taxTemplateLines: 0 });

    // Merged.
    expect((await api.post('/api/v1/accounting/account-merges').send({ sourceAccountId: oldAcc, targetAccountId: newAcc, reason: 'x' })).status).toBe(400);
    const merged = ok<Merged>(await api.post('/api/v1/accounting/account-merges').send({ sourceAccountId: oldAcc, targetAccountId: newAcc, reason: 'Two courier accounts kept by mistake' }));
    expect([merged.balance, Boolean(merged.voucherId)]).toEqual(['1350.00', true]);
    expect([await accountBalance(app, ctx.companyId, oldAcc), await accountBalance(app, ctx.companyId, newAcc)]).toEqual(['0.00', '1850.00']);
    // The cost center's part moved with its cost center; the voucher is dated today.
    const moved = await asSystem(() => prisma.glEntry.findMany({ where: { voucherId: merged.voucherId!, accountId: newAcc }, select: { costCenterId: true, debit: true, postingDate: true } }));
    expect(moved.map((m) => [m.costCenterId, Number(m.debit), m.postingDate.toISOString().slice(0, 10)]).sort()).toEqual([
      [null, 1100, today],
      [office, 250, today],
    ].sort());

    // The old account is closed and marked; its set-up points at the new one.
    const old = await asSystem(() => prisma.glAccount.findUniqueOrThrow({ where: { id: oldAcc } }));
    expect([old.isFrozen, old.isActive, old.mergedIntoId]).toEqual([true, false, newAcc]);
    const lines = await asSystem(() => prisma.budgetAccount.findMany({ where: { budgetId: budget.id }, select: { accountId: true, amount: true } }));
    expect(lines.map((l) => [l.accountId, Number(l.amount)])).toEqual([[newAcc, 7000]]);
    expect((await asSystem(() => prisma.bankMatchingRule.findFirstOrThrow({ where: { companyId: ctx.companyId, name: 'Courier' } }))).accountId).toBe(newAcc);
    expect((await asSystem(() => prisma.recurringJournalLine.findFirstOrThrow({ where: { companyId: ctx.companyId, debit: { gt: 0 } } }))).accountId).toBe(newAcc);
    expect((await asSystem(() => prisma.financialStatementRow.findFirstOrThrow({ where: { templateId: statement.id } }))).accountIds).toEqual([newAcc]);
    expect((await asSystem(() => prisma.assetCategory.findFirstOrThrow({ where: { companyId: ctx.companyId, name: 'Courier vans' } }))).depreciationAccountId).toBe(newAcc);

    // Nothing posts to it any more, and it cannot be opened again.
    const refused = await api.post('/api/v1/accounting/journal-entries').send({ remarks: 'Late', lines: [{ accountId: oldAcc, debit: 10, shopId: ctx.shopId }, { accountId: bank, credit: 10 }] });
    expect(refused.status).toBe(400);
    expect((await api.patch(`/api/v1/accounting/accounts/${oldAcc}`).send({ isFrozen: false })).status).toBe(400);

    // What cannot be merged: again, a system account, a different kind of account.
    const again = await api.post('/api/v1/accounting/account-merges').send({ sourceAccountId: oldAcc, targetAccountId: newAcc, reason: 'Again' });
    expect(again.status).toBe(409);
    expect(messageOf(again)).toMatch(/was merged already/);
    expect(messageOf(await api.post('/api/v1/accounting/account-merges').send({ sourceAccountId: accounts.office_rent, targetAccountId: newAcc, reason: 'Rent into courier' }))).toMatch(/one the books post to by themselves/);
    const third = ok<{ id: string }>(await api.post('/api/v1/accounting/accounts').send({ parentId: chart.find((a) => a.id === accounts.sales)!.parentId, code: '4190', name: 'Other sales', accountType: 'INCOME_ACCOUNT' })).id;
    expect(messageOf(await api.post('/api/v1/accounting/account-merges').send({ sourceAccountId: third, targetAccountId: newAcc, reason: 'Wrong kind' }))).toMatch(/Both accounts must be income accounts/);

    // The books still balance; the merge is listed.
    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);
    const history = ok<{ source: { code: string }; target: { code: string }; reason: string }[]>(await api.get('/api/v1/accounting/account-merges'));
    expect(history.map((h) => [h.source.code, h.target.code, h.reason])).toEqual([['5240', '5241', 'Two courier accounts kept by mistake']]);
  });
});
