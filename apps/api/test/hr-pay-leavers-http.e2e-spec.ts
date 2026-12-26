import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { generateApiKey } from '../src/modules/api-access/api-key-format';
import { AuthService } from '../src/modules/auth/auth.service';
import { monthsLater, monthStart, monthText } from '../src/modules/payroll/pay-months';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { freeFromTax, payReady, startedFrom } from './helpers/pay-ready';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Method = 'get' | 'post' | 'patch' | 'delete';

/** Leaver and extra runs over real HTTP, with every guard of the server. The rules: hr-pay-leavers.e2e-spec.ts. */
describe('Leaver and extra runs over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let owner: WorkflowContext;
  /** Works for HR beside a role that is kept to one shop. */
  let hr: string;
  /** Sees pay and changes nothing. */
  let accountant: string;
  /** Leaves today. */
  let asha: string;
  let basic: string;
  const today = todayDateString();
  const month = today.slice(0, 7);
  const [periodYear, periodMonth] = month.split('-').map(Number);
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
    ({ basic: { id: basic } } = await payReady(prisma, flags, { ...owner, userId: owner.user.id }, { registered: false }));
    await startedFrom(prisma, owner.companyId, month);
    ({ id: asha } = await prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: 'A-1', name: 'Asha', shopId: owner.shopId, joiningDate: new Date('2025-01-01'), exitDate: new Date(today), status: 'ON_NOTICE' } }));
    await freeFromTax(prisma, owner.companyId, asha);
    await call(owner.token, 'post', `/payroll/employees/${asha}/structure`, 201, { componentId: basic, amount: 18_000, effectiveFrom: '2026-01-01', reason: 'New contract' });
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = saved;
    if (app) await app.close();
  });

  async function login(role: RoleName, marks: Json = {}): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `leavers-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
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
  const RUNS = '/payroll/runs';
  const leaver = () => ({ type: 'LEAVER', employeeIds: [asha], key: randomUUID() });
  const extra = () => ({ type: 'EXTRA', periodYear, periodMonth, employeeIds: [asha], key: randomUUID() });
  const typed = (runId: string, more: Json) => ({ employeeId: asha, month, runId, reason: 'As told', key: randomUUID(), ...more });

  it('HR makes a leaver run, types for it, reads it, and deletes it', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await call(hr, 'post', RUNS, 201, leaver());
    const days = await call(hr, 'post', '/payroll/inputs', 201, typed(id, { kind: 'LEAVE_DAYS', number: '0', replaces: null }));
    expect(days).toMatchObject({ kind: 'LEAVE_DAYS', number: '0', runId: id });
    await call(hr, 'post', '/payroll/inputs', 201, typed(id, { kind: 'PAY_BEFORE', amount: '0', replaces: null }));
    await call(hr, 'post', '/payroll/inputs', 201, typed(id, { kind: 'GRATUITY', amount: '50000' }));
    const { run } = await call(hr, 'get', `/payroll/inputs?month=${month}&runId=${id}`, 200);
    expect(run).toMatchObject({ months: [month], people: [{ employeeId: asha, inputs: [{ kind: 'LEAVE_DAYS' }, { kind: 'PAY_BEFORE' }, { kind: 'GRATUITY' }] }] });
    await call(hr, 'post', `${RUNS}/${id}/generate`, 201);
    expect(await call(hr, 'get', `${RUNS}/${id}`, 200)).toMatchObject({ type: 'LEAVER', lastDay: today, people: [{ id: asha, name: 'Asha' }] });
    // Pages that find the run of a month in the list never see it there.
    expect([await call(hr, 'get', RUNS, 200), await call(hr, 'get', `${RUNS}?types=ALL`, 200)]).toMatchObject([[], [{ id, type: 'LEAVER' }]]);
    await call(hr, 'delete', `/payroll/inputs/${days.id}`, 200);
    await call(hr, 'delete', `${RUNS}/${id}`, 200);
    await call(hr, 'get', `${RUNS}/${id}`, 404);
  });

  it('names the field that is wrong, and saves nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const body of [{ ...leaver(), type: 'MONTHLY' }, { ...leaver(), employeeIds: ['x'] }, { ...leaver(), key: 'x' }, { ...extra(), periodMonth: 13 }, { ...extra(), periodYear: undefined }, { ...extra(), employeeIds: Array(201).fill(asha) }]) {
      await call(hr, 'post', RUNS, 400, body);
    }
    expect(await call(hr, 'post', RUNS, 400, { ...leaver(), employeeIds: [] })).toMatchObject({ details: { field: 'employeeIds' } });
    expect(await call(hr, 'post', RUNS, 400, { type: 'LEAVER', employeeIds: [asha] })).toMatchObject({ details: { field: 'key' } });
    expect(await prisma.payrollRun.count({ where: { companyId: owner.companyId } })).toBe(0);

    const { id } = await call(hr, 'post', RUNS, 201, leaver());
    const wrong: [Json, string][] = [
      [{ kind: 'LEAVE_DAYS', amount: '5', replaces: null }, 'number'], [{ kind: 'LEAVE_DAYS', number: '5' }, 'replaces'], [{ kind: 'GRATUITY', amount: '0' }, 'amount'], [{ kind: 'EARLIER_PAY', amount: '0', replaces: null }, 'amount'],
      [{ kind: 'NOTICE_PAY', number: '5' }, 'amount'], [{ kind: 'GRATUITY', amount: '100', runId: 'x' }, 'runId'], [{ kind: 'GRATUITY', amount: '100', runId: undefined }, 'kind'],
    ];
    for (const [more, field] of wrong) expect([more, await call(hr, 'post', '/payroll/inputs', 400, typed(id, more))]).toMatchObject([more, { details: { field } }]);
    expect(await call(hr, 'get', `/payroll/inputs?month=${month}&runId=x`, 400)).toMatchObject({ details: { field: 'runId' } });
    expect(await call(hr, 'get', `/payroll/inputs?month=${monthText(monthsLater(monthStart(month), 1))}&runId=${id}`, 400)).toMatchObject({ details: { field: 'month' } });
    expect(await prisma.hrPayInput.count({ where: { companyId: owner.companyId } })).toBe(0);
  });

  it('is read by whoever sees pay, changed by nobody who only reads, and closed to API keys, other companies and without the new payroll', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await call(hr, 'post', RUNS, 201, extra());
    const [admin, sees] = [await login(RoleName.ADMIN), await login(RoleName.ADMIN, { seesPay: true })];
    for (const token of [accountant, sees]) expect(await call(token, 'get', `${RUNS}/${id}`, 200)).toMatchObject({ type: 'EXTRA', payDue: null, actions: [] });
    await call(admin, 'get', `${RUNS}/${id}`, 403);
    const { key, prefix, hash } = generateApiKey();
    const actor = { companyId: owner.companyId, actorId: owner.user.id };
    await app.get(ConfigDraftService, { strict: false }).create({ ...actor, moduleKey: 'api-access', enabled: true });
    await app.get(ConfigPublishService, { strict: false }).publish({ ...actor, expectedBaseVersion: 0 });
    await prisma.apiKey.create({ data: { companyId: owner.companyId, name: 'Runs', prefix, keyHash: hash, permissions: ['payroll:read', 'payroll:manage'], createdById: owner.user.id } });
    const changes: [Method, string, Json | undefined][] = [['post', RUNS, leaver()], ['delete', `${RUNS}/${id}`, undefined]];
    for (const token of [accountant, sees, admin, key]) for (const [method, path, body] of changes) await call(token, method, path, 403, body);

    const other = await seedWorkflowMasterData(app);
    await openHr(prisma, other.user.id);
    await payReady(prisma, flags, { ...other, userId: other.user.id }, { registered: false });
    await startedFrom(prisma, other.companyId, month);
    await call(other.token, 'get', `${RUNS}/${id}`, 404);
    await call(other.token, 'delete', `${RUNS}/${id}`, 404);
    await call(other.token, 'post', RUNS, 400, leaver());

    await flags.setEnabled(owner.companyId, 'hr-payroll', false);
    for (const [method, path, body] of changes) expect((await send(hr, method, path, body)).status).toBeGreaterThanOrEqual(400);
    expect(await prisma.payrollRun.count({ where: { companyId: owner.companyId } })).toBe(1);
  });

  it('Home names whose last pay is open, also to somebody who only reads pay, and tells them nothing else', async () => {
    if (!E2E_DB_ENABLED) return;
    const open = [{ id: asha, name: 'Asha', lastDay: today, payOpen: true }];
    expect(await call(hr, 'get', '/hr-home', 200)).toMatchObject({ people: expect.any(Object), lastPays: open });
    expect(await call(accountant, 'get', '/hr-home', 200)).toMatchObject({ owner: null, people: null, setup: null, documents: null, lastPays: open });
    expect(await call(await login(RoleName.ADMIN), 'get', '/hr-home', 403)).toMatchObject({ code: 'PEOPLE_READ_ONLY' });
    await prisma.employee.update({ where: { id: asha }, data: { payHiddenAt: monthStart(month) } });
    expect([await call(accountant, 'get', '/hr-home', 200), await call(owner.token, 'get', '/hr-home', 200)]).toMatchObject([{ lastPays: [] }, { lastPays: open }]);
  });
});
