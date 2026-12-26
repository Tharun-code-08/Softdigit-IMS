import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import * as XLSX from 'xlsx';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { payReady } from './helpers/pay-ready';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

/** Such as '2027-01', counted from this month in India. */
const month = (later: number) => {
  const [year, now] = todayDateString().split('-').map(Number);
  return new Date(Date.UTC(year, now - 1 + later, 1)).toISOString().slice(0, 7);
};

/** The Owner's yes and opening totals over real HTTP, with every guard of the server. The rules: hr-pay-confirm and hr-opening-totals. */
describe('Changes that wait and opening totals over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let owner: WorkflowContext;
  let hr: string;
  let accountant: string;
  let asha: Json;
  let basic: Json;
  const env = { MFA_REQUIRED_ROLES: '', SECRET_VAULT_KEYS: `pc1:${Buffer.alloc(32, 5).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: 'pc1' };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    Object.assign(process.env, env);
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    flags = app.get(FeatureFlagsService, { strict: false });
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    hr = await login(RoleName.SALES, { isHr: true });
    accountant = await login(RoleName.ACCOUNTANT);
    asha = await prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: 'E-1', name: 'Asha', shopId: owner.shopId, joiningDate: new Date('2024-01-01') } });
    ({ basic } = await payReady(prisma, flags, { ...owner, userId: owner.user.id }));
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (app) await app.close();
  });

  async function login(role: RoleName, marks: Json = {}): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `wait-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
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
  const code = (hrCodeAt: Date | null) => prisma.session.updateMany({ where: { userId: owner.user.id }, data: { hrCodeAt } });
  const choose = () => call(owner.token, 'post', '/hr-settings/PAYROLL_APPROVAL', 201, { value: 'OWNER_ALL', from: todayDateString(), reason: 'I look at each one' });
  const setPay = (token: string, amount: number, status = 201) => call(token, 'post', `/payroll/employees/${asha.id}/structure`, status, { componentId: basic.id, amount, effectiveFrom: '2026-01-01', reason: 'Raise' });

  it('the Owner chooses with a fresh code that changes wait, and says yes and no to them', async () => {
    if (!E2E_DB_ENABLED) return;
    await setPay(hr, 18_000);
    const setting = { value: 'OWNER_ALL', from: todayDateString(), reason: 'x' };
    expect(await call(hr, 'post', '/hr-settings/PAYROLL_APPROVAL', 403, setting)).toMatchObject({ code: 'OWNER_ONLY' });
    await code(null);
    expect(await call(owner.token, 'post', '/hr-settings/PAYROLL_APPROVAL', 403, setting)).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    await code(new Date());
    expect(await choose()).toMatchObject({ now: { value: 'OWNER_ALL', text: 'The Owner. Changes of pay and accounts wait until the Owner says yes' } });

    expect(await setPay(hr, 20_000)).toEqual({ waits: true });
    const { waiting: [{ id, seen }] } = await call(owner.token, 'get', '/payroll/changes', 200);
    for (const token of [hr, accountant]) await call(token, 'get', '/payroll/changes', 403);
    await call(hr, 'post', `/payroll/changes/${id}/confirm`, 403);
    await code(null);
    expect(await call(owner.token, 'post', `/payroll/changes/${id}/confirm`, 403)).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    expect(await call(owner.token, 'post', `/payroll/changes/${id}/refuse`, 403, { reason: 'No' })).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    await code(new Date());
    expect(await call(owner.token, 'post', `/payroll/changes/${id}/refuse`, 400, { reason: ' ' })).toMatchObject({ details: { field: 'reason' } });
    expect(await call(owner.token, 'post', `/payroll/changes/${id}/confirm`, 409)).toMatchObject({ code: 'CHANGE_LOOKS_DIFFERENT' });
    expect(await call(owner.token, 'post', `/payroll/changes/${id}/confirm`, 200, { seen })).toEqual({ waiting: [] });
    expect(await call(owner.token, 'post', `/payroll/changes/${id}/refuse`, 409, { reason: 'No' })).toMatchObject({ code: 'CHANGE_DECIDED' });
    expect((await call(hr, 'get', `/payroll/employees/${asha.id}/pay`, 200)).lines).toMatchObject([{ amount: '20000', by: 'The SALES' }]);

    const { lines: [{ id: lineId }] } = await call(hr, 'get', `/payroll/employees/${asha.id}/pay`, 200);
    expect(await call(hr, 'post', `/payroll/structure/${lineId}/end`, 200, { lastDay: `${month(3)}-01`, reason: 'Leaves' })).toEqual({ waits: true });
    await flags.setEnabled(owner.companyId, 'hr-payroll', false);
    expect(await call(owner.token, 'get', '/payroll/changes', 403)).toMatchObject({ code: 'PAYROLL_OFF' });
    expect(await call(hr, 'delete', `/payroll/structure/${lineId}?lastDay=${month(3)}-01`, 403)).toMatchObject({ code: 'OWNER_ONLY' });
  });

  describe('what waits and what was refused, on the pages of a person', () => {
    const pay = () => `/payroll/employees/${asha.id}/pay`;
    const bank = () => `/payroll/employees/${asha.id}/bank-accounts`;
    /** An amount and an account that wait, and an amount that was refused. */
    async function ask() {
      await choose();
      await setPay(hr, 20_000);
      const { waiting: [{ id }] } = await call(owner.token, 'get', '/payroll/changes', 200);
      await call(owner.token, 'post', `/payroll/changes/${id}/refuse`, 200, { reason: 'Too much for now' });
      await setPay(hr, 21_000);
      const { version } = await call(hr, 'get', bank(), 200);
      await call(hr, 'post', bank(), 200, { way: 'UPI', from: todayDateString(), upi: 'asha@bank', version });
    }

    it('the Owner and HR read both', async () => {
      if (!E2E_DB_ENABLED) return;
      await ask();
      for (const token of [owner.token, hr]) {
        expect((await call(token, 'get', pay(), 200)).changes).toMatchObject([{ next: '₹21,000 a month', refused: null }, { next: '₹20,000 a month', refused: { reason: 'Too much for now' } }]);
        expect((await call(token, 'get', bank(), 200)).changes).toMatchObject([{ next: 'asha@bank' }]);
      }
    });

    it('the Accountant reads the pay that counts, and nothing of what was only asked for', async () => {
      if (!E2E_DB_ENABLED) return;
      await setPay(owner.token, 18_000);
      await ask();
      const answer = await call(accountant, 'get', pay(), 200);
      expect(answer).toMatchObject({ lines: [{ amount: '18000' }], changes: [] });
      expect(JSON.stringify(answer)).not.toMatch(/20,?000|21,?000|Too much|asha@bank/);
      await call(accountant, 'get', bank(), 403);
    });

    it('an Admin reads neither', async () => {
      if (!E2E_DB_ENABLED) return;
      await ask();
      const admin = await login(RoleName.ADMIN);
      for (const path of [pay(), bank()]) await call(admin, 'get', path, 403);
    });

    it('a salesperson reads neither', async () => {
      if (!E2E_DB_ENABLED) return;
      await ask();
      const seller = await login(RoleName.SALES);
      for (const path of [pay(), bank()]) await call(seller, 'get', path, 403);
    });

    it('HR reads neither of a hidden person, and the Owner both', async () => {
      if (!E2E_DB_ENABLED) return;
      await ask();
      await prisma.employee.update({ where: { id: asha.id }, data: { payHiddenAt: new Date() } });
      for (const path of [pay(), bank()]) {
        expect(await call(hr, 'get', path, 403)).toMatchObject({ code: 'PAY_HIDDEN' });
        expect((await call(owner.token, 'get', path, 200)).changes).not.toEqual([]);
      }
    });
  });

  it('the usage of the organisation and the audit log name nobody with what was decided', async () => {
    if (!E2E_DB_ENABLED) return;
    await choose();
    await setPay(hr, 20_000);
    const { waiting: [{ id }] } = await call(owner.token, 'get', '/payroll/changes', 200);
    await call(owner.token, 'post', `/payroll/changes/${id}/refuse`, 200, { reason: 'Too much for now' });
    await call(hr, 'get', '/payroll/opening-totals', 200);
    const events = () => prisma.tenantUsageEvent.findMany({ where: { companyId: owner.companyId, metric: 'requests' }, select: { dimensions: true } });
    const names = (await events()).map(({ dimensions }) => (dimensions as Json).endpoint as string);
    expect(names).toEqual(expect.arrayContaining(['PayChangesController', 'OpeningTotalsController']));
    expect(names.filter((name) => /^(PayChanges|OpeningTotals)Controller\./.test(name))).toEqual([]);
    const logged = JSON.stringify(await prisma.auditLog.findMany({ where: { companyId: owner.companyId } }));
    expect(logged).toContain('HR_PAY_CHANGE');
    expect(logged).not.toMatch(/20000|Too much/);
  });

  it('HR brings the totals from a file, the Accountant reads them, and nobody else', async () => {
    if (!E2E_DB_ENABLED) return;
    const first = month(1);
    const template = await request(app.getHttpServer()).get(`/api/v1/payroll/opening-totals/template?firstMonth=${first}`).set('Authorization', `Bearer ${hr}`).responseType('blob').expect(200);
    expect(template.headers).toMatchObject({ 'cache-control': 'no-store', 'content-disposition': `attachment; filename="opening-totals-${first}.xlsx"` });
    const book = XLSX.read(template.body);
    const [header, person] = XLSX.utils.sheet_to_json<string[]>(book.Sheets[book.SheetNames[0]], { header: 1 });
    expect(person.filter(Boolean)).toEqual(['E-1', 'Asha']);
    const filled = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(filled, XLSX.utils.aoa_to_sheet([header, ['E-1', 'Asha', ...header.slice(2).map(() => 0)]]), 'Totals');
    const bytes = XLSX.write(filled, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const send = (step: 'check' | 'save', fields: Record<string, string>, token = hr) => {
      const sent = request(app.getHttpServer()).post(`/api/v1/payroll/opening-totals/${step}`).set('Authorization', `Bearer ${token}`);
      for (const [name, value] of Object.entries(fields)) void sent.field(name, value);
      return sent.attach('file', bytes, 'totals.xlsx');
    };
    const { checked } = unwrap<any>((await send('check', { firstMonth: first }).expect(200)).body);
    expect((await send('check', {}).expect(400)).body.error).toMatchObject({ details: { field: 'firstMonth' } });
    expect(unwrap((await send('save', { firstMonth: first, checked, key: randomUUID() }).expect(200)).body)).toEqual({ people: 1, changed: 1 });
    await send('check', { firstMonth: first }, accountant).expect(403);

    expect(await call(accountant, 'get', `/payroll/opening-totals?firstMonth=${first}`, 200)).toMatchObject({ missing: 0, people: [{ mayChange: false, version: 1 }] });
    await call(await login(RoleName.ADMIN), 'get', '/payroll/opening-totals', 403);
    const body = { firstMonth: first, pay: '10', payWithoutBonus: '10', incomeTax: '0', lastYearPay: null, ptFirstHalf: null, ptSecondHalf: null, version: 1 };
    const path = `/payroll/employees/${asha.id}/opening-totals`;
    await call(accountant, 'put', path, 403, body);
    for (const [field, value] of [['pay', '1.234'], ['pay', 10], ['incomeTax', null], ['lastYearPay', undefined], ['version', '1'], ['firstMonth', '2027']] as const) expect(await call(hr, 'put', path, 400, { ...body, [field]: value })).toMatchObject({ details: { field } });
    expect(await call(hr, 'get', '/payroll/opening-totals?firstMonth=2026-09', 400)).toMatchObject({ details: { field: 'firstMonth' } });
  });

  it('free from professional tax is saved with the reason, left as it is by an older page, and told to the Owner and HR alone', async () => {
    if (!E2E_DB_ENABLED) return;
    const path = `/payroll/employees/${asha.id}/statutory`;
    const facts = { disabilityFrom: null, notPaidFrom: null, notPaidReason: null };
    expect(await call(hr, 'post', path, 200, { ...facts, ptFreeReason: 'By the rule', version: 0 })).toMatchObject({ version: 1, facts: { ptFreeReason: 'By the rule' } });
    expect(await call(hr, 'post', path, 200, { ...facts, version: 1 })).toMatchObject({ version: 1, facts: { ptFreeReason: 'By the rule' } });
    expect(JSON.stringify(await call(accountant, 'get', `/payroll/employees/${asha.id}/pay`, 200))).not.toContain('By the rule');
    expect(await call(hr, 'post', path, 200, { ...facts, ptFreeReason: null, version: 1 })).toMatchObject({ version: 2, facts: { ptFreeReason: null } });
    expect(await call(hr, 'post', path, 400, { ...facts, ptFreeReason: 5, version: 2 })).toMatchObject({ details: { field: 'ptFreeReason' } });
  });
});
