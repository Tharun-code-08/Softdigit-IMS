import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { PayslipFilesQueue } from '../src/modules/payroll/payslips/payslip-files.jobs';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { freeFromTax, payReady, startedFrom } from './helpers/pay-ready';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Method = 'get' | 'post' | 'put';

/** The payments of a run over real HTTP, with every guard of the server. The rules: hr-pay-payments.e2e-spec.ts. */
describe('The payments of a run of the new payroll over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: WorkflowContext;
  let hr: string;
  let accountant: string;
  let run: string;
  const month = todayDateString().slice(0, 7);
  const period = { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) };
  const saved = { roles: process.env.MFA_REQUIRED_ROLES, keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    process.env.SECRET_VAULT_KEYS = `pay-http:${Buffer.alloc(32, 'pay-http').toString('base64')}`;
    delete process.env.SECRET_VAULT_ACTIVE_KEY;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    [hr, accountant] = [await login(RoleName.SALES, { isHr: true }), await login(RoleName.ACCOUNTANT)];
    const { basic } = await payReady(prisma, app.get(FeatureFlagsService, { strict: false }), { ...owner, userId: owner.user.id }, { registered: false });
    await startedFrom(prisma, owner.companyId, month);
    for (const [name, amount] of [['Asha', 18_000], ['Bala', 20_000]] as const) {
      const { id } = await prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: `P-${name}`, name, shopId: owner.shopId, joiningDate: new Date('2025-01-01') } });
      await freeFromTax(prisma, owner.companyId, id);
      await call(owner.token, 'post', `/payroll/employees/${id}/structure`, 201, { componentId: basic.id, amount, effectiveFrom: '2026-01-01', reason: 'New contract' });
    }
    run = await approvedRun();
  });
  afterAll(async () => {
    for (const [name, value] of [['MFA_REQUIRED_ROLES', saved.roles], ['SECRET_VAULT_KEYS', saved.keys], ['SECRET_VAULT_ACTIVE_KEY', saved.active]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    if (app) await app.close();
  });

  async function login(role: RoleName, marks: Json = {}): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `pay-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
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
  /** Made, calculated, reviewed and approved by the Owner. */
  async function approvedRun(ownerOnly = false): Promise<string> {
    const { id } = await call(owner.token, 'post', '/payroll/runs', 201, { ...period, ...(ownerOnly && { ownerOnly }) });
    const path = `/payroll/runs/${id}`;
    await call(owner.token, 'post', `${path}/generate`, 201);
    const { calculation, lookAt } = await call(owner.token, 'get', `${path}/check`, 200);
    await call(owner.token, 'post', `${path}/review`, 201, { calculation, confirmed: lookAt.map(({ code, employeeId, hash }: Json) => ({ code, employeeId, hash })) });
    const { netTotal, reviewedAt } = await call(owner.token, 'get', path, 200);
    await call(owner.token, 'post', `${path}/approve`, 201, { expectedNetTotal: netTotal, reviewedAt });
    return id;
  }
  const code = (hrCodeAt: Date | null) => prisma.session.updateMany({ where: { userId: owner.user.id }, data: { hrCodeAt } });
  const list = (token = owner.token) => call(token, 'get', `/payroll/runs/${run}/payments`, 200);
  const cash = (payments: Json[], total: string): Json => ({ ids: payments.map(({ id }) => id), how: 'CASH', date: todayDateString(), reference: null, fileId: null, notPaidBy: [], expectedTotal: total });

  it('reads, holds, releases, records and undoes, with a fresh code where money is said to have moved', async () => {
    if (!E2E_DB_ENABLED) return;
    const res = await send(owner.token, 'get', `/payroll/runs/${run}/payments`);
    expect([res.status, res.headers['cache-control']]).toEqual([200, 'no-store']);
    const { payments, ...rest } = unwrap<Json>(res.body);
    expect(rest).toMatchObject({ made: true, withOwner: false, paid: 'NONE', total: '38000.00', mayRecord: true, mayMakeFile: true, seesAccounts: true, files: [] });
    expect(Object.keys(payments[0]).sort()).toEqual([
      'account', 'accountNow', 'amount', 'bank', 'employee', 'fileId', 'givesPayslip', 'how', 'id', 'inBooks', 'inFiles', 'isHidden', 'isOwn', 'mayChange', 'mayPutInFile', 'other', 'paidOn', 'problem', 'reason', 'reference', 'state', 'undoneOn', 'upi',
    ]);
    const [asha, bala] = payments;

    const steps = `/payroll/payments/${asha.id}`;
    expect(await call(hr, 'post', `${steps}/hold`, 200, { reason: '  Keys   not back ', notPaidBy: [] })).toEqual({ ok: true });
    expect((await list(hr)).payments[0]).toMatchObject({ state: 'HELD', reason: 'Keys not back' });
    await call(hr, 'post', `${steps}/release`, 200, { reason: 'Back' });

    await code(null);
    const both = cash([asha, bala], '38000.00');
    for (const [path, body] of [[`/payroll/runs/${run}/payments`, both], [`${steps}/undo`, { as: 'MISTAKE', date: todayDateString(), reason: 'x' }]] as const) {
      expect(await call(owner.token, 'post', path, 403, body)).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    }
    await code(new Date());
    // The PDFs are not made here.
    const begin = jest.spyOn(app.get(PayslipFilesQueue, { strict: false }), 'begin').mockResolvedValue(undefined);
    expect(await call(owner.token, 'post', `/payroll/runs/${run}/payments`, 200, both)).toEqual({ ok: true, released: 2 });
    expect(begin).toHaveBeenCalledTimes(1);
    expect(await call(accountant, 'get', `/payroll/runs/${run}`, 200)).toMatchObject({ status: 'PAID', paid: 'ALL' });
    await call(owner.token, 'post', `${steps}/undo`, 200, { as: 'CAME_BACK', date: todayDateString(), reason: 'Not given' });
    expect((await list()).payments.map(({ employee, state }: Json) => [employee.name, state])).toEqual([['Asha', 'CAME_BACK'], ['Asha', 'OPEN'], ['Bala', 'PAID']]);
    expect(await call(owner.token, 'post', `/payroll/runs/${run}/return`, 409, { reason: 'Once more', status: 'APPROVED', notPaidBy: [] })).toMatchObject({ code: 'PAYMENTS_STARTED' });
  });

  it('hands out a bank file once, under its own name', async () => {
    if (!E2E_DB_ENABLED) return;
    const { payments: [{ employee: { id: asha } }] } = await list();
    const from = todayDateString();
    await call(owner.token, 'post', `/payroll/employees/${asha}/bank-accounts`, 200, { way: 'BANK', from, holder: 'Asha Rao', account: '001234567890', ifsc: 'HDFC0000123', version: await versionOf(asha) });
    const { payments: [payment] } = await list();
    const asked = { format: 'csv', no: 1, payments: [{ id: payment.id, bankAccountId: payment.accountNow.id }], notPaidBy: [], expectedTotal: '18000.00' };
    const path = `/payroll/runs/${run}/payment-file`;
    await call(accountant, 'post', path, 403, asked);
    await code(null);
    expect(await call(owner.token, 'post', path, 403, asked)).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    await code(new Date());
    const res = await send(owner.token, 'post', path, asked);
    expect([res.status, res.headers['cache-control'], res.headers['content-disposition']]).toEqual([200, 'no-store', `attachment; filename="salaries-${month}-file-1.csv"`]);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.text).toContain('"Asha Rao","001234567890","HDFC0000123","18000.00","NEFT"');
    expect(await call(owner.token, 'post', path, 409, asked)).toMatchObject({ code: 'FILES_CHANGED' });
    expect(await call(owner.token, 'post', path, 409, { ...asked, no: 2 })).toMatchObject({ code: 'IN_A_FILE', details: { files: [{ no: 1 }], people: ['Asha'] } });
  });

  it('names the field that is wrong, and nobody who only reads changes anything', async () => {
    if (!E2E_DB_ENABLED) return;
    const { payments } = await list();
    const good = cash(payments, '38000.00');
    const wrong: [Json, string][] = [
      [{ ids: [] }, 'ids'], [{ ids: ['x'] }, 'ids'], [{ ids: [payments[0].id, payments[0].id] }, 'ids'], [{ how: 'CARD' }, 'how'], [{ date: '2027-02-30' }, 'date'], [{ date: '0027-02-03' }, 'date'],
      [{ how: 'UPI' }, 'reference'], [{ how: 'UPI', reference: '  ' }, 'reference'], [{ reference: 'x'.repeat(101) }, 'reference'], [{ fileId: randomUUID() }, 'fileId'], [{ notPaidBy: undefined }, 'notPaidBy'],
      [{ expectedTotal: 38000 }, 'expectedTotal'], [{ version: 1 }, 'version'],
    ];
    for (const [more, field] of wrong) expect([more, (await call(owner.token, 'post', `/payroll/runs/${run}/payments`, 400, { ...good, ...more })).details.field]).toEqual([more, field]);
    const step = `/payroll/payments/${payments[0].id}`;
    for (const [path, body, field] of [['hold', { reason: ' ', notPaidBy: [] }, 'reason'], ['release', {}, 'reason'], ['undo', { as: 'LOST', date: todayDateString(), reason: 'x' }, 'as']] as const) {
      expect((await call(owner.token, 'post', `${step}/${path}`, 400, body)).details.field).toBe(field);
    }
    await call(accountant, 'post', `/payroll/runs/${run}/payments`, 403, good);
    for (const [path, body] of [['hold', { reason: 'x', notPaidBy: [] }], ['release', { reason: 'x' }], ['undo', { as: 'MISTAKE', date: todayDateString(), reason: 'x' }]] as const) await call(accountant, 'post', `${step}/${path}`, 403, body);
    expect(await list(accountant)).toMatchObject({ mayRecord: false, mayMakeFile: false, seesAccounts: false });
  });

  it('for everybody else each address of a run of the Owner answers as for an id that does not exist', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id: farid } = await prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: 'P-Farid', name: 'Farid', shopId: owner.shopId, joiningDate: new Date('2025-01-01') } });
    await freeFromTax(prisma, owner.companyId, farid);
    const { id: componentId } = await prisma.salaryComponent.findFirstOrThrow({ where: { companyId: owner.companyId, code: 'BASIC' } });
    await call(owner.token, 'post', `/payroll/employees/${farid}/structure`, 201, { componentId, amount: 40_000, effectiveFrom: '2026-01-01', reason: 'New contract' });
    await call(owner.token, 'put', `/employees/${farid}/pay-hidden`, 200, { hidden: true });
    const ownRun = await approvedRun(true);
    const { payments: [{ id }] } = await call(owner.token, 'get', `/payroll/runs/${ownRun}/payments`, 200);
    const answers = async (of: string, payment: string) => {
      const addresses: [Method, string, Json?][] = [
        ['get', `/payroll/runs/${of}/payments`], ['post', `/payroll/runs/${of}/payments`, cash([{ id: payment }], '40000.00')],
        ['post', `/payroll/runs/${of}/payment-file`, { format: 'csv', no: 1, payments: [{ id: payment, bankAccountId: randomUUID() }], notPaidBy: [], expectedTotal: '40000.00' }],
        ['post', `/payroll/payments/${payment}/hold`, { reason: 'x', notPaidBy: [] }], ['post', `/payroll/payments/${payment}/release`, { reason: 'x' }],
        ['post', `/payroll/payments/${payment}/undo`, { as: 'MISTAKE', date: todayDateString(), reason: 'x' }],
      ];
      const said: unknown[][] = [];
      for (const [method, path, body] of addresses) {
        const { status, body: { error } } = await send(hr, method, path, body);
        said.push([method, status, error?.code, error?.message, error?.details]);
      }
      return said;
    };
    const said = await answers(ownRun, id);
    expect(said).toEqual(await answers(randomUUID(), randomUUID()));
    expect(said.map(([, status]) => status)).toEqual(Array(6).fill(404));
  });

  async function versionOf(employeeId: string): Promise<number> {
    return (await call(owner.token, 'get', `/payroll/employees/${employeeId}/bank-accounts`, 200)).version;
  }
});
