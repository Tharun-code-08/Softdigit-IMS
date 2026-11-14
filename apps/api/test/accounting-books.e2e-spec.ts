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

type Account = { id: string; code: string; name: string; parentId: string | null; rootType: string; accountType: string | null; isGroup: boolean; templateKey: string | null; isActive: boolean };
type FiscalYear = { id: string; label: string; startDate: string; endDate: string; periods: { id: string; name: string; status: string }[] };

/**
 * Setting up the books (accounting roadmap slice 1.2): one step seeds the
 * chart of accounts, the current fiscal year with monthly periods and a cost
 * center per shop; the chart then follows its rules; each company sees only
 * its own books.
 */
describe('Accounting books set-up (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  async function companyWithAccounting(): Promise<WorkflowContext> {
    const ctx = await seedWorkflowMasterData(app);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    return ctx;
  }

  it('sets up the books once, then keeps the chart, fiscal years and periods to their rules', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await companyWithAccounting();
    const api = authed(app, ctx.token);

    // Nothing to edit before the books exist.
    expect((await api.get('/api/v1/accounting/accounts').expect(200)).body.data).toEqual([]);
    expect((await api.post('/api/v1/accounting/fiscal-years').send({})).status).toBe(409);

    // Two set-ups at once: exactly one runs.
    const results = await Promise.all([1, 2].map(() => api.post('/api/v1/accounting/setup').send({})));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
    const setUp = unwrap<{ accounts: number; fiscalYear: string; costCenters: number }>(results.find((r) => r.status === 201)!.body);
    expect(setUp.accounts).toBeGreaterThanOrEqual(95);

    const status = unwrap<{ books: string; counts: { accounts: number; fiscalYears: number; costCenters: number }; chartTemplate: string }>(
      (await api.get('/api/v1/accounting/status').expect(200)).body,
    );
    expect(status.books).toBe('SETTING_UP');
    expect(status.chartTemplate).toBe('INDIA_STANDARD');
    expect(status.counts).toEqual({ accounts: setUp.accounts, fiscalYears: 1, costCenters: 2 }); // group + the fixture's one shop

    const accounts = unwrap<Account[]>((await api.get('/api/v1/accounting/accounts').expect(200)).body);
    const byKey = new Map(accounts.filter((a) => a.templateKey).map((a) => [a.templateKey!, a]));
    expect(byKey.get('debtors')).toMatchObject({ accountType: 'RECEIVABLE', rootType: 'ASSET', isGroup: false });
    expect(byKey.get('output_igst')).toMatchObject({ accountType: 'TAX', rootType: 'LIABILITY' });
    const indirect = accounts.find((a) => a.code === '5200')!;

    // Accounts go under groups, take the group's root type, and keep unique codes.
    const courier = unwrap<Account>(
      (await api.post('/api/v1/accounting/accounts').send({ parentId: indirect.id, code: '5299', name: 'Courier Charges', accountType: 'EXPENSE_ACCOUNT' }).expect(201)).body,
    );
    expect(courier).toMatchObject({ rootType: 'EXPENSE', isGroup: false });
    expect((await api.post('/api/v1/accounting/accounts').send({ parentId: courier.id, code: '5298', name: 'Under a ledger' })).status).toBe(400);
    expect((await api.post('/api/v1/accounting/accounts').send({ parentId: indirect.id, code: '5299', name: 'Duplicate' })).status).toBe(409);
    expect((await api.patch(`/api/v1/accounting/accounts/${indirect.id}`).send({ isActive: false })).status).toBe(400);
    const frozen = unwrap<Account & { isFrozen: boolean }>(
      (await api.patch(`/api/v1/accounting/accounts/${courier.id}`).send({ name: 'Courier and Postage', isFrozen: true }).expect(200)).body,
    );
    expect(frozen).toMatchObject({ name: 'Courier and Postage', isFrozen: true });

    // The current fiscal year exists with twelve open periods; the next one can be added.
    let years = unwrap<FiscalYear[]>((await api.get('/api/v1/accounting/fiscal-years').expect(200)).body);
    expect(years).toHaveLength(1);
    expect(years[0].label).toBe(setUp.fiscalYear);
    expect(years[0].periods).toHaveLength(12);
    expect(years[0].periods.every((p) => p.status === 'OPEN')).toBe(true);
    const next = unwrap<FiscalYear>((await api.post('/api/v1/accounting/fiscal-years').send({}).expect(201)).body);
    expect(Number(next.label.slice(0, 4))).toBe(Number(years[0].label.slice(0, 4)) + 1);
    expect((await api.post('/api/v1/accounting/fiscal-years').send({ startYear: Number(next.label.slice(0, 4)) })).status).toBe(409);
    years = unwrap<FiscalYear[]>((await api.get('/api/v1/accounting/fiscal-years').expect(200)).body);
    expect(years.map((y) => y.label)).toEqual([setUp.fiscalYear, next.label]);

    // Periods lock and reopen; closing is the year end's job.
    const april = years[0].periods[0];
    expect(unwrap<{ status: string }>((await api.patch(`/api/v1/accounting/periods/${april.id}`).send({ status: 'LOCKED' }).expect(200)).body).status).toBe('LOCKED');
    expect((await api.patch(`/api/v1/accounting/periods/${april.id}`).send({ status: 'CLOSED' })).status).toBe(400);
    expect(unwrap<{ status: string }>((await api.patch(`/api/v1/accounting/periods/${april.id}`).send({ status: 'OPEN' }).expect(200)).body).status).toBe('OPEN');

    // Another company sees only its own books and cannot touch these.
    const other = await companyWithAccounting();
    const otherApi = authed(app, other.token);
    await otherApi.post('/api/v1/accounting/setup').send({}).expect(201);
    const otherAccounts = unwrap<Account[]>((await otherApi.get('/api/v1/accounting/accounts').expect(200)).body);
    expect(otherAccounts.some((a) => a.code === '5299')).toBe(false);
    expect(otherAccounts.some((a) => a.id === courier.id)).toBe(false);
    expect((await otherApi.patch(`/api/v1/accounting/accounts/${courier.id}`).send({ name: 'Hijack' })).status).toBe(404);
    expect((await otherApi.patch(`/api/v1/accounting/periods/${april.id}`).send({ status: 'LOCKED' })).status).toBe(404);

    // Reading needs accounting:read; administering the books needs accounting:close.
    const password = 'E2eStaff@123';
    const staff = await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.WAREHOUSE_STAFF } });
      return prisma.user.create({
        data: { name: 'Staff', email: `books-staff-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash(password, 4), roleId: role.id, shopId: ctx.shopId, isActive: true },
      });
    });
    const staffApi = authed(app, (await login(app, staff.email, password)).accessToken);
    expect((await staffApi.get('/api/v1/accounting/accounts')).status).toBe(403);
    expect((await staffApi.post('/api/v1/accounting/fiscal-years').send({})).status).toBe(403);
  });
});
