import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { freeFromTax, payReady, startedFrom } from './helpers/pay-ready';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Method = 'get' | 'post';

/** The check, the review and the approval of a run over real HTTP, with every guard of the server. The rules: hr-pay-run.e2e-spec.ts. */
describe('A run of the new payroll over HTTP, from the draft to the yes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let owner: WorkflowContext;
  /** Works for HR beside a role that is kept to one shop. */
  let hr: string;
  let accountant: string;
  /** The address of a calculated draft of this month. */
  let run: string;
  const month = todayDateString().slice(0, 7);
  const saved = process.env.MFA_REQUIRED_ROLES;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    flags = app.get(FeatureFlagsService, { strict: false });
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    [hr, accountant] = [await login(RoleName.SALES, { isHr: true }), await login(RoleName.ACCOUNTANT)];
    const { basic } = await payReady(prisma, flags, { ...owner, userId: owner.user.id }, { registered: false });
    await startedFrom(prisma, owner.companyId, month);
    const asha = await prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: 'R-1', name: 'Asha', shopId: owner.shopId, joiningDate: new Date('2025-01-01') } });
    await freeFromTax(prisma, owner.companyId, asha.id);
    await call(owner.token, 'post', `/payroll/employees/${asha.id}/structure`, 201, { componentId: basic.id, amount: 18_000, effectiveFrom: '2026-01-01', reason: 'New contract' });
    const { id } = await call(hr, 'post', '/payroll/runs', 201, { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) });
    run = `/payroll/runs/${id}`;
    await call(hr, 'post', `${run}/generate`, 201);
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = saved;
    if (app) await app.close();
  });

  async function login(role: RoleName, marks: Json = {}): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `run-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: marks });
    const { accessToken } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return accessToken;
  }
  const send = (token: string, method: Method, path: string, body?: Json) => {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    return body ? sent.send(body) : sent;
  };
  async function call(token: string, method: Method, path: string, status: number, body?: Json) {
    const res = await send(token, method, path, body);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  const confirmed = (check: Json) => check.lookAt.map(({ code, employeeId, hash }: Json) => ({ code, employeeId, hash }));
  const code = (hrCodeAt: Date | null) => prisma.session.updateMany({ where: { userId: owner.user.id }, data: { hrCodeAt } });

  it('HR confirms every point and sends the run, the Owner says yes with a fresh code, and sends it back', async () => {
    if (!E2E_DB_ENABLED) return;
    const res = await send(hr, 'get', `${run}/check`);
    expect([res.status, res.headers['cache-control']]).toEqual([200, 'no-store']);
    const check = unwrap<Json>(res.body);
    expect(check).toMatchObject({ upToDate: true, mustFix: [], lookAt: [{ code: 'NO_BANK', name: 'Asha' }], since: null, comparedWith: null, unread: 0, salaryChanged: [], reviewedAt: null });
    expect(await call(hr, 'get', run, 200)).toMatchObject({ calculation: check.calculation, actions: ['generate', 'review'] });

    const { calculation } = check;
    expect((await call(hr, 'post', `${run}/review`, 409, { calculation, confirmed: [] })).details.check).toEqual(check);
    for (const wrong of [{ calculation: 'x' }, { confirmed: [{ code: 'NO_BANK', employeeId: null, hash: 'x' }] }, { confirmed: 'all' }, { confirmed: [{ ...confirmed(check)[0], text: 'x' }] }]) await call(hr, 'post', `${run}/review`, 400, { calculation, confirmed: confirmed(check), ...wrong });
    await call(hr, 'post', `${run}/review`, 201, { calculation, confirmed: confirmed(check) });

    const { netTotal, reviewedAt } = await call(owner.token, 'get', run, 200);
    expect(await call(accountant, 'get', `${run}/check`, 200)).toMatchObject({ calculation, reviewedAt, lookAt: [] });
    const yes = { expectedNetTotal: netTotal, reviewedAt };
    await code(null);
    expect(await call(owner.token, 'post', `${run}/approve`, 403, yes)).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    await code(new Date());
    expect(await call(hr, 'post', `${run}/approve`, 403, yes)).toMatchObject({ code: 'OWNER_ONLY', message: 'Only the Owner approves payroll here.' });
    await call(owner.token, 'post', `${run}/approve`, 201, yes);
    expect(await call(hr, 'get', `${run}/check`, 409)).toMatchObject({ code: 'RUN_STATUS_CHANGED' });
    const [listed] = await call(hr, 'get', '/payroll/runs', 200);
    expect(listed).toMatchObject({ method: 'FULL', status: 'APPROVED', netTotal: '18000', payDue: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });

    await call(owner.token, 'post', `${run}/return`, 400, { reason: 'Once more', status: 'PAID' });
    expect(await call(owner.token, 'post', `${run}/return`, 409, { reason: 'Once more', status: 'REVIEW' })).toMatchObject({ code: 'RUN_STATUS_CHANGED' });
    await call(owner.token, 'post', `${run}/return`, 201, { reason: 'Once more', status: 'APPROVED' });
    expect(await call(hr, 'get', run, 200)).toMatchObject({ status: 'DRAFT', returnReason: 'Once more' });
  });

  it('is read by whoever sees pay, and goes on with nobody who only reads', async () => {
    if (!E2E_DB_ENABLED) return;
    const [admin, sees] = [await login(RoleName.ADMIN), await login(RoleName.ADMIN, { seesPay: true })];
    for (const token of [accountant, sees]) {
      expect(await call(token, 'get', run, 200)).toMatchObject({ actions: [], payslips: [{ employee: { name: 'Asha' }, facts: null }] });
      await call(token, 'get', `${run}/check`, 200);
    }
    await call(admin, 'get', `${run}/check`, 403);
    for (const token of [accountant, sees, admin]) for (const [step, body] of [['review', {}], ['approve', { expectedNetTotal: '1' }], ['return', { reason: 'Once more' }]] as const) await call(token, 'post', `${run}/${step}`, 403, body);
  });

  it('has no check for a run of the payroll of before, for another company, or while the new payroll is switched off', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await prisma.payrollRun.create({ data: { companyId: owner.companyId, periodYear: 2026, periodMonth: 9 } });
    expect(await call(hr, 'get', `/payroll/runs/${id}/check`, 409)).toMatchObject({ code: 'RUN_IS_SIMPLE' });
    await call(hr, 'get', '/payroll/runs/x/check', 400);
    const other = await seedWorkflowMasterData(app);
    await openHr(prisma, other.user.id);
    await payReady(prisma, flags, { ...other, userId: other.user.id });
    await call(other.token, 'get', `${run}/check`, 404);
    await flags.setEnabled(owner.companyId, 'hr-payroll', false);
    expect(await call(hr, 'get', `${run}/check`, 403)).toMatchObject({ code: 'PAYROLL_OFF' });
    expect(await call(hr, 'post', `${run}/review`, 409, {})).toMatchObject({ code: 'PAYROLL_PAUSED' });
    expect(await call(hr, 'get', run, 200)).toMatchObject({ actions: [], status: 'DRAFT' });
  });
});
