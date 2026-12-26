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
type Method = 'get' | 'post' | 'put' | 'delete';

/** The Owner's own run and a month on trial over real HTTP, with every guard of the server. The rules: hr-pay-owner.e2e-spec.ts and hr-pay-trial.e2e-spec.ts. */
describe("The Owner's own run and a month on trial over HTTP (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let owner: WorkflowContext;
  /** Works for HR beside a role that is kept to one shop. */
  let hr: string;
  let accountant: string;
  let admin: string;
  const month = todayDateString().slice(0, 7);
  const period = { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) };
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
    [hr, accountant, admin] = [await login(RoleName.SALES, { isHr: true }), await login(RoleName.ACCOUNTANT), await login(RoleName.ADMIN, { seesPay: true })];
    const { basic } = await payReady(prisma, flags, { ...owner, userId: owner.user.id }, { registered: false });
    await startedFrom(prisma, owner.companyId, month);
    const hire = async (name: string, amount: number) => {
      const { id } = await prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: `O-${name}`, name, shopId: owner.shopId, joiningDate: new Date('2025-01-01') } });
      await freeFromTax(prisma, owner.companyId, id);
      await call(owner.token, 'post', `/payroll/employees/${id}/structure`, 201, { componentId: basic.id, amount, effectiveFrom: '2026-01-01', reason: 'New contract' });
      return id;
    };
    await hire('Asha', 18_000);
    const farid = await hire('Farid', 40_000);
    await call(owner.token, 'put', `/employees/${farid}/pay-hidden`, 200, { hidden: true });
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = saved;
    if (app) await app.close();
  });

  async function login(role: RoleName, marks: Json = {}): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `own-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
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

  it('the Owner makes a run of their own beside that of HR, and types and reads for it', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const wrong of [false, 'false', 1]) await call(owner.token, 'post', '/payroll/runs', 400, { ...period, ownerOnly: wrong });
    expect(await call(hr, 'post', '/payroll/runs', 403, { ...period, ownerOnly: true })).toMatchObject({ code: 'OWNER_ONLY' });
    const { id: ownRun } = await call(owner.token, 'post', '/payroll/runs', 201, { ...period, ownerOnly: true });
    // HR makes the one of the month as if there was no other.
    const { id: ofHr } = await call(hr, 'post', '/payroll/runs', 201, period);
    await call(owner.token, 'post', `/payroll/runs/${ownRun}/generate`, 201);
    expect(await call(owner.token, 'get', `/payroll/runs/${ownRun}`, 200)).toMatchObject({ id: ownRun, method: 'FULL', ownerOnly: true, netTotal: '40000.00', payslips: [{ employee: { name: 'Farid' } }] });
    expect(await call(owner.token, 'get', `/payroll/runs/${ownRun}/check`, 200)).toMatchObject({ upToDate: true, lookAt: [{ code: 'NO_BANK', name: 'Farid' }] });

    const idsOf = async (token: string, query = '') => (await call(token, 'get', `/payroll/runs${query}`, 200)).map(({ id, ownerOnly }: Json) => [id, ownerOnly]);
    expect([await idsOf(owner.token), await idsOf(owner.token, '?types=ALL')]).toEqual([[[ofHr, undefined]], [[ofHr, false], [ownRun, true]]]);
    for (const token of [hr, accountant, admin]) expect([await idsOf(token), await idsOf(token, '?types=ALL')]).toEqual([[[ofHr, undefined]], [[ofHr, false]]]);
    await call(owner.token, 'get', '/payroll/runs?types=MINE', 400);

    const peopleOf = async (token: string, query = '') => (await call(token, 'get', `/payroll/inputs?month=${month}${query}`, 200)).people.map(({ employee }: Json) => employee.name);
    expect([await peopleOf(owner.token), await peopleOf(owner.token, '&ownerOnly=true'), await peopleOf(hr)]).toEqual([['Asha'], ['Farid'], ['Asha']]);
    for (const token of [hr, accountant, admin]) expect(await call(token, 'get', `/payroll/inputs?month=${month}&ownerOnly=true`, 403)).toMatchObject({ code: 'OWNER_ONLY' });
  });

  it('for everybody else each address of it answers as for an id that does not exist', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id: ownRun } = await call(owner.token, 'post', '/payroll/runs', 201, { ...period, ownerOnly: true });
    await call(owner.token, 'post', `/payroll/runs/${ownRun}/generate`, 201);
    const { id: payslipId, lines: [{ id: lineId }] } = await prisma.payslip.findFirstOrThrow({ where: { runId: ownRun }, include: { lines: true } });
    const addresses = (run: string, payslip: string, line: string): [Method, string, Json?][] => [
      ['get', `/payroll/runs/${run}`], ['get', `/payroll/runs/${run}/check`], ['get', `/payroll/runs/${run}/export`], ['post', `/payroll/runs/${run}/generate`], ['post', `/payroll/runs/${run}/review`, {}],
      ['post', `/payroll/runs/${run}/approve`, { expectedNetTotal: '40000.00' }], ['post', `/payroll/runs/${run}/return`, { reason: 'Once more' }],
      ['post', `/payroll/runs/${run}/pay`, { expectedNetTotal: '40000.00', paymentReference: 'B-1', paymentDate: `${month}-01` }],
      ['post', `/payroll/payslips/${payslip}/lines`, { name: 'Bonus', type: 'EARNING', amount: 5 }], ['delete', `/payroll/payslips/lines/${line}`],
    ];
    const answers = async (token: string, ...of: [string, string, string]) => {
      const said: unknown[][] = [];
      for (const [method, path, body] of addresses(...of)) {
        const { status, body: { error } } = await send(token, method, path, body);
        said.push([method, status, error?.code, error?.message, error?.details]);
      }
      return said;
    };
    for (const token of [hr, accountant, admin]) expect(await answers(token, ownRun, payslipId, lineId)).toEqual(await answers(token, randomUUID(), randomUUID(), randomUUID()));
    // HR has every right that such a step needs, so each of them says that nothing is there.
    expect((await answers(hr, ownRun, payslipId, lineId)).map(([, status]) => status)).toEqual(Array(10).fill(404));

    const seen = JSON.stringify([await call(hr, 'get', '/hr-history?take=100', 200), await call(hr, 'get', '/hr-home', 200)]);
    expect(seen).not.toMatch(new RegExp(`${ownRun}|40000\\.00`));
    expect(await prisma.auditLog.count({ where: { companyId: owner.companyId, entityId: ownRun } })).toBe(0);
  });

  it('Home names it to the Owner beside the run of HR, and compares only that one', async () => {
    if (!E2E_DB_ENABLED) return;
    const waiting = { companyId: owner.companyId, ...period, method: 'FULL', status: 'REVIEW', employeeCount: 1 } as const;
    const { id: ofHr } = await prisma.payrollRun.create({ data: { ...waiting, netTotal: 18_000, reviewedAt: new Date('2027-02-01T05:00:00Z') } });
    const { id: ownRun } = await prisma.payrollRun.create({ data: { ...waiting, netTotal: 40_000, reviewedAt: new Date('2027-02-02T05:00:00Z'), ownerOnly: true } });
    const { owner: blocks } = await call(owner.token, 'get', '/hr-home', 200);
    expect(blocks).toMatchObject({
      needsYou: [{ id: ofHr, ownerOnly: false, month, since: '2027-02-01T05:00:00.000Z' }, { id: ownRun, ownerOnly: true, month, since: '2027-02-02T05:00:00.000Z' }],
      late: [], run: { month, status: 'REVIEW', people: 1, net: '18000.00', before: null },
    });
  });

  it('a month on trial is for whoever changes pay, while the new payroll is switched on', async () => {
    if (!E2E_DB_ENABLED) return;
    const asked = { month: '2026-10', numbers: [] };
    const res = await send(hr, 'post', '/payroll/trial', asked);
    expect([res.status, res.headers['cache-control']]).toEqual([200, 'no-store']);
    const answer = unwrap<Json>(res.body);
    expect(answer).toMatchObject({ month: '2026-10', hasRun: false, people: [{ employee: { name: 'Asha' }, now: { net: '18000.00' } }] });
    // Nobody is told how many people are not in it.
    expect(answer).not.toHaveProperty('ownerOnlyCount');
    expect(await call(hr, 'post', '/payroll/trial', 409, { month, numbers: [] })).toMatchObject({ code: 'NOT_A_TRIAL' });
    expect(await call(hr, 'post', '/payroll/trial', 400, { month: '2026-10' })).toMatchObject({ details: { field: 'numbers' } });
    for (const token of [accountant, admin]) await call(token, 'post', '/payroll/trial', 403, asked);
    await flags.setEnabled(owner.companyId, 'hr-payroll', false);
    expect(await call(hr, 'post', '/payroll/trial', 403, asked)).toMatchObject({ code: 'PAYROLL_OFF' });
  });
});
