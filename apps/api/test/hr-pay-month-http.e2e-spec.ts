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
type Method = 'get' | 'post' | 'patch' | 'delete';

/** The month of the new payroll over real HTTP, with every guard of the server. The rules: hr-pay-month.e2e-spec.ts. */
describe('The month of the new payroll over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let owner: WorkflowContext;
  /** Works for HR beside a role that is kept to one shop. */
  let hr: string;
  let accountant: string;
  let asha: Json;
  let basic: Json;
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
    ({ basic } = await payReady(prisma, flags, { ...owner, userId: owner.user.id }, { registered: false }));
    await startedFrom(prisma, owner.companyId, month);
    asha = await prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: 'M-1', name: 'Asha', shopId: owner.shopId, joiningDate: new Date('2025-01-01') } });
    await freeFromTax(prisma, owner.companyId, asha.id);
    await call(owner.token, 'post', `/payroll/employees/${asha.id}/structure`, 201, { componentId: basic.id, amount: 18_000, effectiveFrom: '2026-01-01', reason: 'New contract' });
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = saved;
    if (app) await app.close();
  });

  async function login(role: RoleName, marks: Json = {}): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `mon-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: marks });
    const { accessToken } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return accessToken;
  }
  async function call(token: string, method: Method, path: string, status: number, body?: Json) {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    const res = await (body ? sent.send(body) : sent);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  const days = (number: string, replaces: string | null = null) => ({ employeeId: asha.id, month, kind: 'UNPAID_DAYS', number, replaces, reason: 'Unpaid leave', key: randomUUID() });
  const INPUTS = '/payroll/inputs';
  const run = () => ({ periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) });

  it('HR types, makes the run and calculates it; without a look at its check it stays a draft, and nobody is paid by it', async () => {
    if (!E2E_DB_ENABLED) return;
    const typed = await call(hr, 'post', INPUTS, 201, days('1'));
    expect(typed).toMatchObject({ kind: 'UNPAID_DAYS', number: '1', by: 'The SALES' });
    expect(await call(hr, 'post', INPUTS, 409, days('2'))).toMatchObject({ code: 'CHANGED_MEANWHILE', details: { by: 'The SALES', at: typed.at } });
    expect(await call(hr, 'post', INPUTS, 400, { ...days('1.555'), kind: 'HOURS' })).toMatchObject({ message: 'Use at most two decimals, such as 7.25.', details: { field: 'number' } });
    const { id } = await call(hr, 'post', '/payroll/runs', 201, run());
    const { netTotal } = await call(hr, 'post', `/payroll/runs/${id}/generate`, 201);
    const page = await call(accountant, 'get', `/payroll/runs/${id}`, 200);
    expect(page).toMatchObject({ method: 'FULL', netTotal, actions: [], payslips: [{ net: netTotal, lines: [{ kind: 'BASIC', source: 'PAY', detail: { of: 'MONTH', unpaidDays: '1' } }] }] });
    expect((await call(hr, 'get', '/payroll/runs', 200)).map((one: Json) => one.id)).toEqual([id]);
    expect(await call(owner.token, 'post', `/payroll/runs/${id}/review`, 409, {})).toMatchObject({ code: 'FINDINGS_CHANGED' });
    for (const [step, body] of [['return', { reason: 'Once more' }], ['approve', { expectedNetTotal: netTotal }]] as const) {
      expect(await call(owner.token, 'post', `/payroll/runs/${id}/${step}`, 409, body)).toMatchObject({ code: 'RUN_STATUS_CHANGED' });
    }
    expect(await call(owner.token, 'post', `/payroll/runs/${id}/pay`, 409, { expectedNetTotal: netTotal, paymentReference: 'B-1', paymentDate: todayDateString() })).toMatchObject({ code: 'USE_PAYMENTS' });
    expect(await call(owner.token, 'post', `/payroll/payslips/${page.payslips[0].id}/lines`, 409, { name: 'Gift', type: 'EARNING', amount: 5 })).toMatchObject({ code: 'USE_INPUTS' });
    expect(await call(hr, 'delete', `${INPUTS}/${typed.id}`, 200)).toEqual({ ok: true });
    expect(await call(hr, 'get', `/payroll/runs/${id}`, 200)).toMatchObject({ outOfDate: true });
  });

  it('is read by whoever sees pay, and changed by nobody who only reads', async () => {
    if (!E2E_DB_ENABLED) return;
    const typed = await call(hr, 'post', INPUTS, 201, days('1'));
    const [admin, sees] = [await login(RoleName.ADMIN), await login(RoleName.ADMIN, { seesPay: true })];
    const changes: [Method, string, Json?][] = [['post', INPUTS, days('2')], ['delete', `${INPUTS}/${typed.id}`], ['post', '/payroll/runs', run()], ['patch', `/payroll/components/${basic.id}`, { reducedForUnpaid: false }]];
    for (const token of [accountant, sees, admin]) for (const [method, path, body] of changes) await call(token, method, path, 403, body);
    for (const token of [accountant, sees]) {
      expect(await call(token, 'get', `${INPUTS}?month=${month}`, 200)).toMatchObject({ people: [{ employee: { name: 'Asha' }, mayType: false, inputs: [{ number: '1' }] }] });
    }
    const history = await call(sees, 'get', '/hr-history?kind=pay&take=100', 200);
    const lines: Json[] = Array.isArray(history) ? history : history.data;
    expect(lines.find(({ action }) => action === 'PAY_INPUT_ADDED')).toMatchObject({ employee: { name: 'Asha' }, changes: [{ field: 'month', to: month }, { field: 'unpaidDays', to: '1' }], reason: 'Unpaid leave' });
    await call(admin, 'get', `${INPUTS}?month=${month}`, 403);
  });

  it('the usage of the organisation counts the requests and does not say what was typed or taken out', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await call(hr, 'post', INPUTS, 201, days('1'));
    await call(hr, 'delete', `${INPUTS}/${id}`, 200);
    const events = () => prisma.tenantUsageEvent.findMany({ where: { companyId: owner.companyId, dimensions: { path: ['endpoint'], string_starts_with: 'Pay' } }, select: { dimensions: true } });
    // Of these two requests and of the pay that was set before them. The outcome of a request is written after its answer.
    for (let tries = 0; tries < 50 && (await events()).length < 6; tries++) await new Promise((done) => setTimeout(done, 100));
    const written = await events();
    expect(written).toHaveLength(6);
    for (const { dimensions } of written) expect(dimensions).not.toHaveProperty('method');
    expect(new Set(written.map(({ dimensions }) => (dimensions as Json).endpoint))).toEqual(new Set(['PayrollController']));
  });

  it('is closed while the new payroll is switched off, and to another company', async () => {
    if (!E2E_DB_ENABLED) return;
    const typed = await call(hr, 'post', INPUTS, 201, days('1'));
    const other = await seedWorkflowMasterData(app);
    await openHr(prisma, other.user.id);
    await payReady(prisma, flags, { ...other, userId: other.user.id });
    await startedFrom(prisma, other.companyId, month);
    expect(await call(other.token, 'get', `${INPUTS}?month=${month}`, 200)).toMatchObject({ people: [] });
    await call(other.token, 'post', INPUTS, 404, days('2'));
    await call(other.token, 'delete', `${INPUTS}/${typed.id}`, 404);
    await flags.setEnabled(owner.companyId, 'hr-payroll', false);
    for (const [method, path, body] of [['get', `${INPUTS}?month=${month}`], ['post', INPUTS, days('2')], ['delete', `${INPUTS}/${typed.id}`]] as [Method, string, Json?][]) {
      expect(await call(owner.token, method, path, 403, body)).toMatchObject({ code: 'PAYROLL_OFF' });
    }
    expect(await call(owner.token, 'post', '/payroll/runs', 409, run())).toMatchObject({ code: 'PAYROLL_PAUSED' });
  });
});
