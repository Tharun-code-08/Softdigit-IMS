import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { payReady, startedFrom } from './helpers/pay-ready';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;

/** The accounts of payroll in the books over real HTTP, with every guard of the server. The rules: hr-pay-books.e2e-spec.ts. */
describe('Payroll in the books over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: WorkflowContext;
  let hr: string;
  let accountant: string;
  let nobody: string;
  const month = todayDateString().slice(0, 7);
  const savedRoles = process.env.MFA_REQUIRED_ROLES;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    [hr, accountant, nobody] = [await login(RoleName.SALES, { isHr: true }), await login(RoleName.ACCOUNTANT), await login(RoleName.SALES)];
    await payReady(prisma, flags(), { ...owner, userId: owner.user.id }, { registered: false });
    await startedFrom(prisma, owner.companyId, month);
  });
  afterAll(async () => {
    if (savedRoles === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = savedRoles;
    if (app) await app.close();
  });

  const flags = () => app.get(FeatureFlagsService, { strict: false });
  async function login(role: RoleName, marks: Json = {}): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `pay-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: marks });
    const { accessToken } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return accessToken;
  }
  async function call(token: string, method: 'get' | 'put' | 'delete', path: string, status: number, body?: Json) {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    const res = await (body ? sent.send(body) : sent);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  const row = (list: Json, name: string) => list.rows.find((one: Json) => one.row === name);

  it('gives a company that has started payroll its accounts with the books, and shows and changes them by the rights', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await call(owner.token, 'get', '/payroll/setup/accounts', 200)).toMatchObject({ inUse: false, rows: [] });
    await activateBooks(app, owner);
    expect(await prisma.glAccount.count({ where: { companyId: owner.companyId, code: { startsWith: '217' } } })).toBe(8);

    const [ofOwner, ofHr, ofAccountant] = [await call(owner.token, 'get', '/payroll/setup/accounts', 200), await call(hr, 'get', '/payroll/setup/accounts', 200), await call(accountant, 'get', '/payroll/setup/accounts', 200)];
    const mayChange = (list: Json) => ['SALARIES', 'NET_SALARY'].map((name) => row(list, name).mayChange);
    expect([mayChange(ofOwner), mayChange(ofHr), mayChange(ofAccountant)]).toEqual([[true, true], [true, false], [false, false]]);
    await call(nobody, 'get', '/payroll/setup/accounts', 403);

    const { version, choices } = ofOwner;
    const misc = choices.COST.find(({ name }: Json) => name.startsWith('5223')).id;
    await call(accountant, 'put', '/payroll/setup/accounts/GRATUITY', 403, { accountId: misc, version });
    expect(await call(hr, 'put', '/payroll/setup/accounts/NET_SALARY', 403, { accountId: null, version })).toMatchObject({ code: 'OWNER_ONLY' });
    expect(await call(hr, 'put', '/payroll/setup/accounts/GRATUITY', 400, { accountId: 'x', version })).toMatchObject({ details: { field: 'accountId' } });
    await call(hr, 'put', '/payroll/setup/accounts/NOTHING', 404, { accountId: null, version });
    expect(row(await call(hr, 'put', '/payroll/setup/accounts/GRATUITY', 200, { accountId: misc, version }), 'GRATUITY')).toMatchObject({ account: { id: misc }, isStart: false });

    // Whoever records payments needs these also while the new payroll is switched off.
    await flags().setEnabled(owner.companyId, 'hr-payroll', false);
    expect(await call(hr, 'get', '/payroll/setup/accounts', 403)).toMatchObject({ code: 'PAYROLL_OFF' });
    expect(await call(hr, 'get', '/payroll/money-accounts', 200)).toMatchObject({ inUse: true, accounts: expect.arrayContaining([expect.objectContaining({ kind: 'BANK' })]) });
    await call(nobody, 'get', '/payroll/money-accounts', 403);
  });

  it('keeps a shop that only a payslip names, because entries stand at it', async () => {
    if (!E2E_DB_ENABLED) return;
    const { companyId } = owner;
    const shop = (name: string) => prisma.shop.create({ data: { companyId, shopNumber: `PH-${randomUUID().slice(0, 8)}`, shopName: name, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `${randomUUID().slice(0, 8)}@e2e.local` } });
    const [kept, unused] = [await shop('Kept'), await shop('Unused')];
    const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: 'P-1', name: 'Asha', shopId: owner.shopId } });
    const { id: runId } = await prisma.payrollRun.create({ data: { companyId, periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)), method: 'FULL', status: 'REVIEW' } });
    await prisma.payslip.create({ data: { runId, companyId, employeeId, forYear: Number(month.slice(0, 4)), forMonth: Number(month.slice(5)), shopDays: [{ shopId: kept.id, days: 31 }] } });
    expect((await call(owner.token, 'delete', `/shops/${kept.id}`, 400)).message).toContain('payroll runs');
    await call(owner.token, 'delete', `/shops/${unused.id}`, 200);
  });
});
