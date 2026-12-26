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

/** Advances and leaving somebody out over real HTTP, with every guard of the server. The rules: hr-pay-owed.e2e-spec.ts. */
describe('What is owed in the new payroll over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let owner: WorkflowContext;
  /** Works for HR beside a role that is kept to one shop. */
  let hr: string;
  let accountant: string;
  let asha: string;
  const OWED = '/payroll/advances';
  const today = todayDateString();
  const month = today.slice(0, 7);
  const next = monthText(monthsLater(monthStart(month), 1));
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
    ({ id: asha } = await prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: 'A-1', name: 'Asha', shopId: owner.shopId, joiningDate: new Date('2025-01-01') } }));
    await freeFromTax(prisma, owner.companyId, asha);
    await call(owner.token, 'post', `/payroll/employees/${asha}/structure`, 201, { componentId: basic.id, amount: 18_000, effectiveFrom: '2026-01-01', reason: 'New contract' });
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = saved;
    if (app) await app.close();
  });

  async function login(role: RoleName, marks: Json = {}): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `owed-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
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
  const limits = () => `${OWED}/limits?employeeId=${asha}&givenOn=${today}`;
  const advance = () => ({ employeeId: asha, amount: '6000', givenOn: today, monthlyCut: '2000', firstCut: month, reason: 'School fees', key: randomUUID() });
  const cash = () => ({ amount: '1500.50', paidOn: today, how: 'CASH', reference: null, key: randomUUID() });
  const plan = { monthlyCut: '2500', skipped: [] as string[], reason: 'As agreed', version: 1 };
  /** Every change of a debt, as the page sends it. */
  const changes = (id: string, payment: string): [Method, string, Json][] => [
    ['post', OWED, advance()], ['patch', `${OWED}/${id}`, plan], ['post', `${OWED}/${id}/paid-back`, cash()], ['post', `${OWED}/${id}/close`, { as: 'GIVEN_UP', left: '6000.00', reason: 'As agreed', key: randomUUID() }],
    ['post', `${OWED}/${id}/paid-back/${payment}/take-back`, { reason: 'Typed twice' }],
  ];

  it('HR gives an advance within the limits, changes its plan, records what comes back, and closes it', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await call(hr, 'get', limits(), 200)).toEqual({ fullMonth: '18000.00', open: '0.00', most: '36000.00', mostCut: '6000.00', cuts: 12, firstCuts: [month, next], inBooks: false });
    const { id } = await call(hr, 'post', OWED, 201, advance());
    const res = await send(accountant, 'get', OWED);
    expect([res.status, res.headers['cache-control']]).toEqual([200, 'no-store']);
    expect(unwrap<Json[]>(res.body)).toMatchObject([{ id, employee: { id: asha, name: 'Asha' }, kind: 'ADVANCE', left: '6000.00', nextCut: month, skipped: [], mayChange: false, lastDay: null, moves: [] }]);

    expect(await call(hr, 'patch', `${OWED}/${id}`, 200, { ...plan, skipped: [month] })).toMatchObject({ monthlyCut: '2500.00', skipped: [month], nextCut: next, version: 2 });
    const back = await call(hr, 'post', `${OWED}/${id}/paid-back`, 201, cash());
    expect(back).toMatchObject({ left: '4499.50', paidBack: '1500.50', moves: [{ what: 'PAID_BACK', how: 'CASH', day: today, by: 'The SALES', takenBack: null }] });
    expect(await call(hr, 'post', `${OWED}/${id}/close`, 409, { as: 'GIVEN_UP', left: '6000.00', reason: 'As agreed', key: randomUUID() })).toMatchObject({ code: 'CHANGED_MEANWHILE' });
    expect(await call(hr, 'post', `${OWED}/${id}/close`, 201, { as: 'GIVEN_UP', left: '4499.50', reason: 'As agreed', key: randomUUID() })).toMatchObject({ left: '0.00', nextCut: null });
    expect([await call(hr, 'get', OWED, 200), (await call(hr, 'get', `${OWED}?show=all&employeeId=${asha}`, 200)).length]).toEqual([[], 1]);
    expect(await call(hr, 'post', `${OWED}/${id}/paid-back/${back.moves[0].id}/take-back`, 200, { reason: 'Typed twice' })).toMatchObject({ left: '1500.50', moves: [{ takenBack: { by: 'The SALES', reason: 'Typed twice' } }, { what: 'GIVEN_UP' }] });
  });

  it('names the field that is wrong, and saves nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await call(hr, 'post', OWED, 201, advance());
    const wrong: [Method, string, Json | undefined, string][] = [
      ['get', `${OWED}?show=mine`, undefined, 'show'], ['get', `${OWED}/limits?employeeId=x&givenOn=${today}`, undefined, 'employeeId'], ['get', `${OWED}/limits?employeeId=${asha}&givenOn=2026-13-01`, undefined, 'givenOn'],
      ['post', OWED, { ...advance(), amount: 6_000 }, 'amount'], ['post', OWED, { ...advance(), amount: '0.00' }, 'amount'], ['post', OWED, { ...advance(), firstCut: today }, 'firstCut'],
      ['post', OWED, { ...advance(), reason: ' ' }, 'reason'], ['post', OWED, { ...advance(), key: 'x' }, 'key'],
      ['patch', `${OWED}/${id}`, { ...plan, skipped: [month, month] }, 'skipped'], ['patch', `${OWED}/${id}`, { ...plan, version: 0 }, 'version'],
      ['post', `${OWED}/${id}/paid-back`, { ...cash(), how: 'GIVEN_UP' }, 'how'], ['post', `${OWED}/${id}/paid-back`, { ...cash(), how: 'BANK' }, 'reference'],
      ['post', `${OWED}/${id}/close`, { as: 'GIVEN_UP', reason: 'As agreed', key: randomUUID() }, 'left'], ['post', `${OWED}/${id}/close`, { as: 'CASH', reason: 'As agreed', key: randomUUID() }, 'as'],
      ['post', `${OWED}/${id}/paid-back/${randomUUID()}/take-back`, { reason: '' }, 'reason'],
    ];
    for (const [method, path, body, field] of wrong) expect([path, field, await call(hr, method, path, 400, body)]).toMatchObject([path, field, { details: { field } }]);
    await call(hr, 'patch', `${OWED}/x`, 400, plan);
    expect(await call(hr, 'get', OWED, 200)).toMatchObject([{ id, left: '6000.00', version: 1, moves: [] }]);
  });

  it('needs a code of the last minutes where an amount is added or taken back, and none for the plan', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await call(hr, 'post', OWED, 201, advance());
    const { moves: [{ id: payment }] } = await call(hr, 'post', `${OWED}/${id}/paid-back`, 201, cash());
    await prisma.session.updateMany({ where: { user: { memberships: { some: { companyId: owner.companyId } } } }, data: { hrCodeAt: null } });
    for (const token of [hr, owner.token]) {
      for (const [method, path, body] of changes(id, payment).filter(([one]) => one === 'post')) expect(await call(token, method, path, 403, body)).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    }
    expect(await call(hr, 'patch', `${OWED}/${id}`, 200, plan)).toMatchObject({ monthlyCut: '2500.00' });
    await call(hr, 'get', limits(), 200);
  });

  it('is read by whoever sees pay, changed by nobody who only reads, and closed to API keys, other companies and without the new payroll', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await call(hr, 'post', OWED, 201, advance());
    const { moves: [{ id: payment }] } = await call(hr, 'post', `${OWED}/${id}/paid-back`, 201, cash());
    const [admin, sees] = [await login(RoleName.ADMIN), await login(RoleName.ADMIN, { seesPay: true })];
    for (const token of [accountant, sees]) expect(await call(token, 'get', OWED, 200)).toMatchObject([{ id, mayChange: false }]);
    await call(admin, 'get', OWED, 403);
    for (const token of [accountant, sees, admin]) for (const [method, path, body] of [['get', limits()] as const, ...changes(id, payment)]) await call(token, method, path, 403, body);

    const { key, prefix, hash } = generateApiKey();
    const actor = { companyId: owner.companyId, actorId: owner.user.id };
    await app.get(ConfigDraftService, { strict: false }).create({ ...actor, moduleKey: 'api-access', enabled: true });
    await app.get(ConfigPublishService, { strict: false }).publish({ ...actor, expectedBaseVersion: 0 });
    await prisma.apiKey.create({ data: { companyId: owner.companyId, name: 'Owed', prefix, keyHash: hash, permissions: ['payroll:read', 'payroll:manage'], createdById: owner.user.id } });
    for (const [method, path, body] of [['get', OWED] as const, ['get', limits()] as const, ...changes(id, payment)]) await call(key, method, path, 403, body);

    const other = await seedWorkflowMasterData(app);
    await openHr(prisma, other.user.id);
    await payReady(prisma, flags, { ...other, userId: other.user.id });
    await startedFrom(prisma, other.companyId, month);
    expect(await call(other.token, 'get', `${OWED}?show=all`, 200)).toEqual([]);
    for (const [method, path, body] of [['get', limits()] as const, ...changes(id, payment)]) await call(other.token, method, path, 404, body);

    await flags.setEnabled(owner.companyId, 'hr-payroll', false);
    for (const [method, path, body] of [['get', OWED] as const, ['get', limits()] as const, ...changes(id, payment)]) expect(await call(owner.token, method, path, 403, body)).toMatchObject({ code: 'PAYROLL_OFF' });
    expect(await prisma.hrOwedPayment.count({ where: { companyId: owner.companyId } })).toBe(1);
  });

  it('HR leaves somebody out of a month, and why is read by the Owner and HR alone', async () => {
    if (!E2E_DB_ENABLED) return;
    const leftOut = () => ({ employeeId: asha, month, kind: 'LEAVE_OUT', reason: 'Under inquiry', key: randomUUID() });
    // It has neither an amount nor a number, and what is sent with it is not looked at.
    const { id } = await call(hr, 'post', '/payroll/inputs', 201, { ...leftOut(), amount: '5', number: '1' });
    expect(await call(hr, 'post', '/payroll/inputs', 409, leftOut())).toMatchObject({ code: 'ALREADY_TYPED' });
    const inputOf = async (token: string) => (await call(token, 'get', `/payroll/inputs?month=${month}`, 200)).people[0];
    for (const [token, reason] of [[owner.token, 'Under inquiry'], [hr, 'Under inquiry'], [accountant, null]] as const) {
      expect(await inputOf(token)).toMatchObject({ state: 'OPEN', changedAfter: false, lastDay: null, inputs: [{ id, kind: 'LEAVE_OUT', amount: null, number: null, reason }] });
    }
    const historyOf = async (token: string) => JSON.stringify(await call(token, 'get', '/hr-history?kind=pay&take=100', 200));
    const sees = await login(RoleName.ADMIN, { seesPay: true });
    expect([await historyOf(hr), await historyOf(sees)]).toEqual([expect.stringContaining('Under inquiry'), expect.not.stringContaining('Under inquiry')]);

    const { id: run } = await call(hr, 'post', '/payroll/runs', 201, { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) });
    expect(await call(hr, 'post', `/payroll/runs/${run}/generate`, 201)).toMatchObject({ created: 0, notCalculated: [] });
    expect((await call(accountant, 'get', `/payroll/runs/${run}/check`, 200)).lookAt).toMatchObject([{ code: 'LEFT_OUT', name: 'Asha', text: expect.not.stringContaining('Under inquiry') }]);
    expect(await call(hr, 'delete', `/payroll/inputs/${id}`, 200)).toEqual({ ok: true });
    expect(await call(hr, 'post', `/payroll/runs/${run}/generate`, 201)).toMatchObject({ created: 1, netTotal: '18000.00' });
  });
});
