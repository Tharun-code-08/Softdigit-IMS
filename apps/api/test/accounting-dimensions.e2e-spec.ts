import type { INestApplication } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Value = { id: string; code: string; name: string; isActive: boolean };
type Dimension = { id: string; name: string; requiredOnPnl: boolean; isActive: boolean; values: Value[] };
type Entry = { id: string; status: string; voucherId: string | null; items: { dimensions: Record<string, string> }[] };
type Section = { rows: { code: string; amounts: string[] }[]; total: string[] };
type ByDimension = { columns: { label: string; kind: string; valueId: string | null }[]; income: Section; expense: Section; netProfit: string[] };
type Pnl = { dimension: { name: string; valueLabel: string } | null; income: Section; expense: Section; netProfit: string[] };
type TrialBalance = { dimension: { valueLabel: string } | null; rows: { code: string; period: { debit: string; credit: string } }[]; balanced: boolean };
type Ledger = { closingBalance: string; lines: { debit: string; dimensions: { code: string }[] }[] };

/**
 * Accounting dimensions (accounting roadmap 2, slice 10.1a): set-up, values on journal lines, the ledger rows written
 * with them, the reports that filter and split by them, and the rules on required, inactive and used values.
 */
describe('Accounting dimensions (e2e)', () => {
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

  it('tags journal lines by project, reports profit by project, and keeps used values', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    const api = authed(app, ctx.token);
    await api.post('/api/v1/accounting/setup').send({}).expect(201);
    const accounts = unwrap<{ id: string; templateKey: string | null }[]>((await api.get('/api/v1/accounting/accounts').expect(200)).body);
    const acc = Object.fromEntries(accounts.filter((a) => a.templateKey).map((a) => [a.templateKey!, a.id]));
    const status = unwrap<{ currentFiscalYear: { start: string } }>((await api.get('/api/v1/accounting/status').expect(200)).body);
    const start = status.currentFiscalYear.start;
    const day = start.slice(0, 8) + '15';

    // Set-up: a Project dimension with two values; at most five dimensions; names unique.
    const project = unwrap<Dimension>((await api.post('/api/v1/accounting/dimensions').send({ name: 'Project' }).expect(201)).body);
    const p1 = unwrap<Value>((await api.post(`/api/v1/accounting/dimensions/${project.id}/values`).send({ code: 'P-1', name: 'Fit-out' }).expect(201)).body);
    const p2 = unwrap<Value>((await api.post(`/api/v1/accounting/dimensions/${project.id}/values`).send({ code: 'P-2', name: 'Launch' }).expect(201)).body);
    expect((await api.post(`/api/v1/accounting/dimensions/${project.id}/values`).send({ code: 'P-1', name: 'Again' })).status).toBe(409);
    expect((await api.post('/api/v1/accounting/dimensions').send({ name: 'Project' })).status).toBe(409);
    const extra: Dimension[] = [];
    for (const name of ['Department', 'Region', 'Channel', 'Fund']) extra.push(unwrap<Dimension>((await api.post('/api/v1/accounting/dimensions').send({ name }).expect(201)).body));
    const sixth = await api.post('/api/v1/accounting/dimensions').send({ name: 'Sixth' });
    expect(sixth.status).toBe(400);
    expect(JSON.stringify(sixth.body)).toMatch(/at most 5 dimensions/);
    for (const d of extra.slice(1)) await api.delete(`/api/v1/accounting/dimensions/${d.id}`).expect(200);
    const department = extra[0];
    const sales1 = unwrap<Value>((await api.post(`/api/v1/accounting/dimensions/${department.id}/values`).send({ code: 'S', name: 'Sales' }).expect(201)).body);

    // Journals: values on some lines, none on others.
    const post = async (lines: unknown[], expectStatus = 201) => {
      const res = await api.post('/api/v1/accounting/journal-entries').send({ postingDate: day, remarks: 'Dimensions', lines });
      if (expectStatus !== 201) return res;
      expect(res.status).toBe(201);
      const draft = unwrap<Entry>(res.body);
      return unwrap<Entry>((await api.post(`/api/v1/accounting/journal-entries/${draft.id}/submit`).send({}).expect(201)).body);
    };
    const rent = (await post([
      { accountId: acc.office_rent, debit: 3000, shopId: ctx.shopId, dimensions: { [project.id]: p1.id, [department.id]: sales1.id } },
      { accountId: acc.cash, credit: 3000 },
    ])) as Entry;
    expect(rent.status).toBe('POSTED');
    expect(rent.items[0].dimensions).toEqual({ [project.id]: p1.id, [department.id]: sales1.id });
    await post([
      { accountId: acc.office_rent, debit: 1000, shopId: ctx.shopId, dimensions: { [project.id]: p2.id } },
      { accountId: acc.office_rent, debit: 500, shopId: ctx.shopId },
      { accountId: acc.cash, credit: 1500 },
    ]);
    await post([
      { accountId: acc.cash, debit: 8000 },
      { accountId: acc.sales, credit: 8000, shopId: ctx.shopId, dimensions: { [project.id]: p1.id } },
    ]);
    const rows = await TenantContext.runWithSystemAccess(() => prisma.glEntryDimension.findMany({ where: { companyId: ctx.companyId } }));
    expect(rows).toHaveLength(4);

    // Profit and loss by project: a column per value, no value, and the total.
    const byProject = async () => unwrap<ByDimension>((await api.get(`/api/v1/accounting/reports/profit-and-loss-by-dimension?dimensionId=${project.id}&from=${start}`).expect(200)).body);
    let split = await byProject();
    expect(split.columns.map((c) => c.label)).toEqual(['P-1 Fit-out', 'P-2 Launch', 'No Project', 'Total']);
    expect(split.income.total).toEqual(['8000.00', '0.00', '0.00', '8000.00']);
    expect(split.expense.total).toEqual(['3000.00', '1000.00', '500.00', '4500.00']);
    expect(split.netProfit).toEqual(['5000.00', '-1000.00', '-500.00', '3500.00']);
    const whole = unwrap<Pnl>((await api.get(`/api/v1/accounting/reports/profit-and-loss?from=${start}`).expect(200)).body);
    expect(whole.netProfit).toEqual(['3500.00']);

    // The same filter on the profit and loss, trial balance and general ledger.
    const onlyP1 = unwrap<Pnl>((await api.get(`/api/v1/accounting/reports/profit-and-loss?from=${start}&dimensionId=${project.id}&dimensionValue=${p1.id}`).expect(200)).body);
    expect(onlyP1).toMatchObject({ dimension: { name: 'Project', valueLabel: 'P-1 Fit-out' }, netProfit: ['5000.00'] });
    const untagged = unwrap<Pnl>((await api.get(`/api/v1/accounting/reports/profit-and-loss?from=${start}&dimensionId=${project.id}&dimensionValue=none`).expect(200)).body);
    expect(untagged).toMatchObject({ dimension: { valueLabel: 'No Project' }, netProfit: ['-500.00'] });
    const tb = unwrap<TrialBalance>((await api.get(`/api/v1/accounting/reports/trial-balance?from=${start}&dimensionId=${project.id}&dimensionValue=${p1.id}`).expect(200)).body);
    expect(tb.dimension?.valueLabel).toBe('P-1 Fit-out');
    expect(tb.rows.map((r) => [r.code, r.period.debit, r.period.credit])).toEqual(expect.arrayContaining([['5202', '3000.00', '0.00']]));
    expect(tb.rows.find((r) => r.code === '1131')).toBeUndefined(); // cash lines carry no project
    expect(tb.balanced).toBe(false);
    const rentLedger = unwrap<Ledger>((await api.get(`/api/v1/accounting/reports/general-ledger?accountId=${acc.office_rent}&from=${start}&dimensionId=${project.id}&dimensionValue=${p2.id}`).expect(200)).body);
    expect(rentLedger.lines.map((l) => l.debit)).toEqual(['1000.00']);
    expect(rentLedger.lines[0].dimensions.map((d) => d.code)).toEqual(['P-2']);
    expect((await api.get(`/api/v1/accounting/reports/trial-balance?dimensionId=${project.id}`)).status).toBe(400);
    expect((await api.get(`/api/v1/accounting/reports/trial-balance?dimensionId=${project.id}&dimensionValue=${sales1.id}`)).status).toBe(400);

    // Cancelling posts a reversal with the same values, so the project nets to nothing.
    await api.post(`/api/v1/accounting/journal-entries/${rent.id}/cancel`).send({ reason: 'Wrong month' }).expect(201);
    split = await byProject();
    expect(split.expense.total).toEqual(['0.00', '1000.00', '500.00', '1500.00']);
    expect(await TenantContext.runWithSystemAccess(() => prisma.glEntryDimension.count({ where: { companyId: ctx.companyId } }))).toBe(6);

    // Lines must name values of the right dimension; the database keeps ledger dimensions as written.
    expect((await post([{ accountId: acc.office_rent, debit: 1, shopId: ctx.shopId, dimensions: { [project.id]: sales1.id } }, { accountId: acc.cash, credit: 1 }], 400)).status).toBe(400);
    expect((await post([{ accountId: acc.office_rent, debit: 1, shopId: ctx.shopId, dimensions: { project: 'P-1' } }, { accountId: acc.cash, credit: 1 }], 400)).status).toBe(400);
    await expect(
      TenantContext.runWithSystemAccess(() => prisma.$executeRaw(Prisma.sql`UPDATE gl_entry_dimensions SET value_id = ${p2.id}::uuid WHERE company_id = ${ctx.companyId}::uuid`)),
    ).rejects.toThrow(/ACCOUNTING_LEDGER_IMMUTABLE/);

    // Required on income and expense lines, from now on.
    await api.patch(`/api/v1/accounting/dimensions/${project.id}`).send({ requiredOnPnl: true }).expect(200);
    const missing = await post([{ accountId: acc.office_rent, debit: 10, shopId: ctx.shopId }, { accountId: acc.cash, credit: 10 }], 400);
    expect(missing.status).toBe(400);
    expect(JSON.stringify(missing.body)).toMatch(/Line 1: choose a Project/);
    await post([{ accountId: acc.office_rent, debit: 10, shopId: ctx.shopId, dimensions: { [project.id]: p2.id } }, { accountId: acc.cash, credit: 10 }]);

    // An inactive value cannot be picked; a used one cannot be deleted; an unused one can.
    await api.patch(`/api/v1/accounting/dimensions/values/${p2.id}`).send({ isActive: false }).expect(200);
    const inactive = await post([{ accountId: acc.office_rent, debit: 10, shopId: ctx.shopId, dimensions: { [project.id]: p2.id } }, { accountId: acc.cash, credit: 10 }], 400);
    expect(JSON.stringify(inactive.body)).toMatch(/no longer in use/);
    expect((await api.delete(`/api/v1/accounting/dimensions/values/${p1.id}`)).status).toBe(409);
    expect((await api.delete(`/api/v1/accounting/dimensions/${project.id}`)).status).toBe(409);
    const spare = unwrap<Value>((await api.post(`/api/v1/accounting/dimensions/${project.id}/values`).send({ code: 'P-9', name: 'Spare' }).expect(201)).body);
    await api.delete(`/api/v1/accounting/dimensions/values/${spare.id}`).expect(200);
    const list = unwrap<Dimension[]>((await api.get('/api/v1/accounting/dimensions').expect(200)).body);
    expect(list.map((d) => d.name)).toEqual(['Project', 'Department']);
    expect(list[0]).toMatchObject({ requiredOnPnl: true, values: [expect.objectContaining({ code: 'P-1', isActive: true }), expect.objectContaining({ code: 'P-2', isActive: false })] });

    // Set-up needs accounting:close; a warehouse user can do neither.
    const staff = await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.WAREHOUSE_STAFF } });
      return prisma.user.create({ data: { name: 'Staff dims', email: `dims-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash('E2eUser@123', 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    const staffApi = authed(app, (await login(app, staff.email, 'E2eUser@123')).accessToken);
    expect((await staffApi.get('/api/v1/accounting/dimensions')).status).toBe(403);
    expect((await staffApi.post('/api/v1/accounting/dimensions').send({ name: 'Mine' })).status).toBe(403);
  });
});
