import type { INestApplication } from '@nestjs/common';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;

/** The rules of the HR role over HTTP, on a real database: nothing changes until the company has it. */
describe('HR role: rules (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: WorkflowContext;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ctx = await seedWorkflowMasterData(app);
  });
  afterAll(async () => {
    if (app) await app.close();
  });

  async function switchHr(on: boolean) {
    await app.get(FeatureFlagsService, { strict: false }).setEnabled(ctx.companyId, 'hr-office', on);
    if (on) await openHr(prisma, ctx.user.id);
  }

  async function call(method: 'get' | 'post' | 'patch', path: string, status: number, body?: Json) {
    const request = authed(app, ctx.token)[method](`/api/v1${path}`);
    const res = await (body ? request.send(body) : request);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }

  /** Runs `work` with the same login in another role: rights are worked out again on every request. */
  async function asAdmin(work: () => Promise<void>) {
    const setRole = async (name: 'ADMIN' | 'OWNER') => {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name } });
      await prisma.user.update({ where: { id: ctx.user.id }, data: { roleId } });
      await prisma.companyMembership.updateMany({ where: { userId: ctx.user.id, companyId: ctx.companyId }, data: { roleId } });
    };
    await setRole('ADMIN');
    try {
      await work();
    } finally {
      await setRole('OWNER');
    }
  }

  it('an Admin changes staff until the company has the HR role, and only sees them after that', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await call('post', '/employees', 201, { name: 'Asha Rao', employeeCode: 'HR-1' });
    await asAdmin(() => call('patch', `/employees/${person.id}`, 200, { designation: 'Cashier' }));
    await switchHr(true);
    await asAdmin(async () => {
      expect(await call('patch', `/employees/${person.id}`, 403, { designation: 'Lead' })).toMatchObject({ code: 'PEOPLE_READ_ONLY' });
      expect(await call('post', '/employees', 403, { name: 'New' })).toMatchObject({ code: 'PEOPLE_READ_ONLY' });
      expect(await call('post', '/employees/departments', 403, { name: 'Sales' })).toMatchObject({ code: 'PEOPLE_READ_ONLY' });
      expect(await call('get', `/employees/${person.id}`, 200)).toMatchObject({ designation: 'Cashier' });
    });
    await call('patch', `/employees/${person.id}`, 200, { designation: 'Lead' });
    await switchHr(false);
    await asAdmin(() => call('patch', `/employees/${person.id}`, 200, { designation: 'Cashier' }));
  });

  it('the Owner approves the run that was on the screen, not one that came again with the same total', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await call('post', '/employees', 201, { name: 'Ravi', employeeCode: 'HR-2', joiningDate: '2026-01-01' });
    const basic = await call('post', '/payroll/components', 201, { code: 'BASIC', name: 'Basic' });
    await call('post', `/payroll/employees/${person.id}/structure`, 201, { componentId: basic.id, amount: 20_000, effectiveFrom: '2026-01-01' });
    const { id } = await call('post', '/payroll/runs', 201, { periodYear: 2026, periodMonth: 11 });
    const run = `/payroll/runs/${id}`;
    const { notCalculated } = await call('post', `${run}/generate`, 201);
    const confirmed = { confirmedEmployeeIds: notCalculated.map((entry: Json) => entry.employeeId) };
    await call('post', `${run}/review`, 201, confirmed);
    const first = await call('get', run, 200);
    expect(first.actions).toEqual(['approve', 'return']);
    await call('post', `${run}/return`, 201, { reason: 'One more look' });
    await call('post', `${run}/review`, 201, confirmed);

    const expectedNetTotal = '20000.00';
    expect(await call('post', `${run}/approve`, 409, { expectedNetTotal, reviewedAt: first.reviewedAt })).toMatchObject({ code: 'RUN_TOTAL_CHANGED' });
    await switchHr(true);
    // A page that does not say which run it showed.
    expect(await call('post', `${run}/approve`, 409, { expectedNetTotal })).toMatchObject({ code: 'RUN_TOTAL_CHANGED' });
    const { reviewedAt } = await call('get', run, 200);
    await call('post', `${run}/approve`, 201, { expectedNetTotal, reviewedAt });
    expect((await call('get', run, 200)).actions).toEqual(['return', 'pay']);
    await switchHr(false);
  });
});
