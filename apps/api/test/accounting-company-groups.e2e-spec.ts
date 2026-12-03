import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Member = { companyId: string; code: string; name: string; isParent: boolean };
type State = { group: { id: string; name: string; baseCurrency: string; members: Member[] } | null; memberOf: { name: string; parent: { code: string; name: string } } | null };
type Candidate = { companyId: string; code: string; reason: string | null };
type Row = { accountId: string; code: string; name: string; amounts: string[] };
type Section = { rows: Row[]; total: string[] };
type Column = { companyId: string | null; code: string | null; label: string };
type Header = { group: { name: string; baseCurrency: string }; companies: { companyId: string }[]; unmatched: { companyCode: string; code: string; name: string }[]; eliminations: boolean };
type Pnl = Header & { columns: Column[]; income: Section; expense: Section; netProfit: string[] };
type BalanceSheet = Header & { columns: Column[]; asset: Section; difference: string[]; provisionalProfit: string[] };
type TrialBalance = Header & { rows: { code: string; name: string; closing: { debit: string; credit: string } }[]; balanced: boolean };

/**
 * Company groups (accounting roadmap 2, slice 10.2a): a parent company groups companies whose books its people can
 * close, and reads a trial balance, profit and loss and balance sheet over all of them, accounts joined by the chart
 * template, a company's own accounts on rows of their own. Only for someone who may read reports in every company.
 */
describe('Company groups and consolidated reports (e2e)', () => {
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
  const codeOf = (res: Response) => String(res.body?.error?.code ?? res.body?.code ?? '');
  const system = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);

  /** Rent (and, for B, fuel on its own account) paid from cash, posted. */
  const journal = async (ctx: WorkflowContext, lines: { accountId: string; amount: number }[], cash: string) => {
    const api = authed(app, ctx.token);
    const total = lines.reduce((a, l) => a + l.amount, 0);
    const draft = ok<{ id: string }>(
      await api.post('/api/v1/accounting/journal-entries').send({
        remarks: 'Group test',
        lines: [...lines.map((l) => ({ accountId: l.accountId, debit: l.amount, shopId: ctx.shopId })), { accountId: cash, credit: total }],
      }),
    );
    ok(await api.post(`/api/v1/accounting/journal-entries/${draft.id}/submit`).send({}));
  };

  it('groups companies and consolidates their reports, for people who may read every company', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const c = await seedWorkflowMasterData(app);
    const booksA = await activateBooks(app, a);
    const booksB = await activateBooks(app, b);
    const apiA = authed(app, a.token);
    const apiB = authed(app, b.token);
    const [coA, coB, coC] = await system(() => Promise.all([a, b, c].map((x) => prisma.company.findUniqueOrThrow({ where: { id: x.companyId }, select: { companyCode: true, companyName: true } }))));

    // A's owner is a salesperson in B, and owns nothing in C but is a member there too.
    const [sales, owner] = await system(() => Promise.all([prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } }), prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } })]));
    const inB = await system(() => prisma.companyMembership.create({ data: { userId: a.user.id, companyId: b.companyId, roleId: sales.id, defaultShopId: b.shopId } }));
    await system(() => prisma.companyMembership.create({ data: { userId: a.user.id, companyId: c.companyId, roleId: owner.id, defaultShopId: c.shopId } }));

    // Postings: A pays 1,000 rent; B pays 500 rent and 200 fuel on an account of its own.
    const accountsB = ok<{ id: string; code: string }[]>(await apiB.get('/api/v1/accounting/accounts'));
    const indirectB = accountsB.find((x) => x.code === '5200')!;
    const fuel = ok<{ id: string }>(await apiB.post('/api/v1/accounting/accounts').send({ parentId: indirectB.id, code: '5301', name: 'Fuel' }));
    await journal(a, [{ accountId: booksA.accounts.office_rent, amount: 1000 }], booksA.accounts.cash);
    await journal(b, [{ accountId: booksB.accounts.office_rent, amount: 500 }, { accountId: fuel.id, amount: 200 }], booksB.accounts.cash);

    // No group yet: none to show, and none to report on.
    expect(ok<State>(await apiA.get('/api/v1/accounting/group'))).toEqual({ group: null, memberOf: null });
    expect((await apiA.get('/api/v1/accounting/group/reports/profit-and-loss')).status).toBe(404);

    const created = ok<State>(await apiA.post('/api/v1/accounting/group').send({ name: '  Acme group  ' }));
    expect(created.group).toMatchObject({ name: 'Acme group', baseCurrency: 'INR' });
    expect(created.group!.members.map((m) => [m.companyId, m.isParent])).toEqual([[a.companyId, true]]);
    expect((await apiA.post('/api/v1/accounting/group').send({ name: 'Again' })).status).toBe(409);

    // Candidates: B needs the right to close its books; C has no accounting turned on.
    const candidates = ok<Candidate[]>(await apiA.get('/api/v1/accounting/group/candidates'));
    expect(candidates.find((x) => x.companyId === b.companyId)?.reason).toBe('You need the right to close the books there');
    expect(candidates.find((x) => x.companyId === c.companyId)?.reason).toBe('Accounting is not turned on there');
    const refused = await apiA.post('/api/v1/accounting/group/members').send({ companyId: b.companyId });
    expect(refused.status).toBe(400);
    expect(messageOf(refused)).toBe(`${coB.companyCode} ${coB.companyName} cannot join the group: you need the right to close the books there`);
    const stranger = await apiA.post('/api/v1/accounting/group/members').send({ companyId: '00000000-0000-4000-8000-000000000000' });
    expect(stranger.status).toBe(403);
    expect(messageOf(stranger)).toBe('You can only add a company you belong to');
    expect((await apiA.post('/api/v1/accounting/group/members').send({ companyId: c.companyId })).status).toBe(400);

    // As an owner in B, A's owner can add it.
    await system(() => prisma.companyMembership.update({ where: { id: inB.id }, data: { roleId: owner.id } }));
    const joined = ok<State>(await apiA.post('/api/v1/accounting/group/members').send({ companyId: b.companyId }));
    expect(joined.group!.members.map((m) => m.companyId)).toEqual([a.companyId, b.companyId]);
    expect(ok<Candidate[]>(await apiA.get('/api/v1/accounting/group/candidates')).find((x) => x.companyId === b.companyId)?.reason).toBe('Already in this group');

    // B sees that it is in A's group, and cannot start its own.
    expect(ok<State>(await apiB.get('/api/v1/accounting/group')).memberOf).toEqual({ name: 'Acme group', parent: { code: coA.companyCode, name: coA.companyName } });
    const own = await apiB.post('/api/v1/accounting/group').send({ name: 'B group' });
    expect(own.status).toBe(409);
    expect(messageOf(own)).toBe(`This company is in Acme group, the group of ${coA.companyCode} ${coA.companyName}`);
    expect(await system(() => prisma.companyGroup.count({ where: { companyId: b.companyId } }))).toBe(0);

    // Profit and loss: a column for A, for B and the group. Rent joins on the template; B's fuel is its own row.
    const pnl = ok<Pnl>(await apiA.get('/api/v1/accounting/group/reports/profit-and-loss'));
    expect(pnl.columns.map((x) => x.companyId)).toEqual([a.companyId, b.companyId, null]);
    expect(pnl.eliminations).toBe(false);
    const rent = pnl.expense.rows.find((r) => r.code === '5202')!;
    expect(rent.amounts).toEqual(['1000.00', '500.00', '1500.00']);
    expect(pnl.expense.rows.find((r) => r.code === '5301')).toMatchObject({ name: `Fuel (${coB.companyCode})`, amounts: ['0.00', '200.00', '200.00'] });
    expect(pnl.expense.total).toEqual(['1000.00', '700.00', '1700.00']);
    expect(pnl.netProfit).toEqual(['-1000.00', '-700.00', '-1700.00']);
    expect(pnl.unmatched).toEqual([{ companyId: b.companyId, companyCode: coB.companyCode, accountId: fuel.id, code: '5301', name: 'Fuel' }]);

    // Balance sheet: cash down by each company's spend; every column balances.
    const bs = ok<BalanceSheet>(await apiA.get('/api/v1/accounting/group/reports/balance-sheet'));
    expect(bs.asset.rows.find((r) => r.code === '1131')?.amounts).toEqual(['-1000.00', '-700.00', '-1700.00']);
    expect(bs.provisionalProfit).toEqual(['-1000.00', '-700.00', '-1700.00']);
    expect(bs.difference).toEqual(['0.00', '0.00', '0.00']);

    // Trial balance: one set of rows over both companies, balanced.
    const tb = ok<TrialBalance>(await apiA.get('/api/v1/accounting/group/reports/trial-balance'));
    expect(tb.balanced).toBe(true);
    expect(tb.rows.find((r) => r.code === '5202')?.closing).toEqual({ debit: '1500.00', credit: '0.00' });
    expect(tb.rows.find((r) => r.code === '1131')?.closing).toEqual({ debit: '0.00', credit: '1700.00' });

    // Without report rights in B, no group report at all, naming B.
    await system(() => prisma.companyMembership.update({ where: { id: inB.id }, data: { roleId: sales.id } }));
    const denied = await apiA.get('/api/v1/accounting/group/reports/profit-and-loss');
    expect(denied.status).toBe(403);
    expect(codeOf(denied)).toBe('GROUP_REPORT_ACCESS');
    expect(messageOf(denied)).toContain(`Missing: ${coB.companyCode} ${coB.companyName}`);
    await system(() => prisma.companyMembership.update({ where: { id: inB.id }, data: { roleId: owner.id } }));

    // A company whose books moved to another currency stops the reports until it is sorted out.
    await system(() => prisma.accountingSettings.update({ where: { companyId: b.companyId }, data: { baseCurrency: 'USD' } }));
    const mixed = await apiA.get('/api/v1/accounting/group/reports/balance-sheet');
    expect(mixed.status).toBe(409);
    expect(codeOf(mixed)).toBe('GROUP_CURRENCY_MISMATCH');
    expect(messageOf(mixed)).toContain(`${coB.companyCode} ${coB.companyName} uses USD`);
    await system(() => prisma.accountingSettings.update({ where: { companyId: b.companyId }, data: { baseCurrency: 'INR' } }));

    // B's own audit trail records joining; A's records the group's changes.
    const audit = await system(() =>
      prisma.auditLog.findMany({ where: { entityType: { in: ['COMPANY_GROUP', 'COMPANY_GROUP_MEMBERSHIP'] }, companyId: { in: [a.companyId, b.companyId] } }, select: { companyId: true, entityType: true, action: true } }),
    );
    expect(audit).toEqual(expect.arrayContaining([
      { companyId: b.companyId, entityType: 'COMPANY_GROUP_MEMBERSHIP', action: 'CREATE' },
      { companyId: a.companyId, entityType: 'COMPANY_GROUP', action: 'CREATE' },
    ]));

    // The parent stays; B leaves, and the reports are A's alone.
    expect((await apiA.delete(`/api/v1/accounting/group/members/${a.companyId}`)).status).toBe(400);
    ok(await apiA.delete(`/api/v1/accounting/group/members/${b.companyId}`));
    const alone = ok<Pnl>(await apiA.get('/api/v1/accounting/group/reports/profit-and-loss'));
    expect(alone.columns.map((x) => x.companyId)).toEqual([a.companyId, null]);
    expect(alone.netProfit).toEqual(['-1000.00', '-1000.00']);
    expect(ok<State>(await apiB.get('/api/v1/accounting/group')).memberOf).toBeNull();

    // Renamed, then ended.
    expect(ok<State>(await apiA.patch('/api/v1/accounting/group').send({ name: 'Acme holdings' })).group?.name).toBe('Acme holdings');
    expect(ok<State>(await apiA.delete('/api/v1/accounting/group'))).toEqual({ group: null, memberOf: null });
    expect(coC.companyCode).toBeTruthy();
  });
});
