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
import { decideCovers, PAY_SWITCHES, payReady } from './helpers/pay-ready';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

/** Such as '2027-01', counted from this month in India. */
const month = (later: number) => {
  const [year, now] = todayDateString().split('-').map(Number);
  return new Date(Date.UTC(year, now - 1 + later, 1)).toISOString().slice(0, 7);
};

/** Pay setup and the start of the new payroll over real HTTP, with every guard of the server. The rules: hr-pay-setup.e2e-spec.ts. */
describe('Pay setup over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let owner: WorkflowContext;
  /** Works for HR beside a role that is kept to one shop. */
  let hr: string;
  let accountant: string;
  let admin: string;
  let asha: Json;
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
    hr = await login(RoleName.SALES, { isHr: true });
    accountant = await login(RoleName.ACCOUNTANT);
    admin = await login(RoleName.ADMIN);
    asha = await hire('Asha');
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = saved;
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
  const hire = (name: string) => prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: `P-${randomUUID().slice(0, 6)}`, name, shopId: owner.shopId, joiningDate: new Date('2025-01-01') } });
  async function call(token: string, method: Method, path: string, status: number, body?: Json) {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    const res = await (body ? sent.send(body) : sent);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  const asOwner = (method: Method, path: string, status: number, body?: Json) => call(owner.token, method, path, status, body);
  const setup = () => asOwner('get', '/payroll/setup', 200);
  const ready = () => payReady(prisma, flags, { ...owner, userId: owner.user.id });
  const pay = (person: Json, part: Json, amount: number, token = owner.token) => call(token, 'post', `/payroll/employees/${person.id}/structure`, 201, { componentId: part.id, amount, effectiveFrom: '2026-01-01', reason: 'As agreed' });
  /** What the start is sent, once it is decided who is in PF and in ESI. */
  const start = async (more: Json = {}) => {
    await decideCovers(prisma, { companyId: owner.companyId, userId: owner.user.id }, month(1));
    return { firstMonth: month(1), endOldDeductions: true, deleteDrafts: false, version: (await setup()).version, ...more };
  };

  it('is closed until the new payroll is switched on, and then HR enters what it needs', async () => {
    if (!E2E_DB_ENABLED) return;
    await flags.setEnabled(owner.companyId, 'hr-people', true);
    for (const path of ['/payroll/setup', '/payroll/local-bodies']) expect(await asOwner('get', path, 403)).toMatchObject({ code: 'PAYROLL_OFF' });
    expect(await asOwner('post', '/payroll/components', 403, { code: 'HRA', name: 'House rent', kind: 'HOUSE_RENT' })).toMatchObject({ code: 'PAYROLL_OFF' });
    expect((await asOwner('get', '/hr-settings', 200)).map(({ key }: Json) => key)).toEqual(['NEW_PHONE', 'HR_CONTACT']);

    for (const feature of PAY_SWITCHES) await flags.setEnabled(owner.companyId, feature, true);
    const missing = async () => (await call(hr, 'get', `/payroll/setup?month=${month(1)}`, 200)).missing.map(({ code }: Json) => code);
    expect(await missing()).toEqual(['DAYS_FROM', 'PF_ESI', 'DEFAULT_SHOP', 'SHOP_PLACE', 'OPENING_TOTALS']);
    expect(await call(hr, 'post', '/payroll/components', 201, { code: 'HRA', name: 'House rent', kind: 'HOUSE_RENT' })).toMatchObject({ kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' });
    await call(hr, 'post', '/hr-settings/DAYS_FROM', 201, { value: 'TYPED', from: '2026-10-01', reason: 'No attendance yet' });
    const registration = { pfRegistered: true, pfCode: 'TNMAS0012345000', pfSince: '2024-04-01', esiRegistered: false, esiCode: null, esiSince: null };
    expect(await call(hr, 'patch', '/payroll/setup', 200, { ...registration, defaultShopId: owner.shopId, version: 0 })).toMatchObject({ ...registration, version: 1 });
    const { places: [{ id, startAmounts }] } = await call(hr, 'post', '/payroll/local-bodies', 201, { name: 'Chennai', kind: 'CHENNAI', version: 1 });
    // A shop that is switched off, and somebody in HR whose own role is for another shop.
    const { id: closed } = await prisma.shop.create({
      data: { companyId: owner.companyId, shopNumber: `C-${randomUUID().slice(0, 8)}`, shopName: 'Closed', isActive: false, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: 'closed@e2e.local' },
    });
    await call(hr, 'put', `/payroll/shops/${closed}/place`, 200, { state: 'KA', localBodyId: null, version: 2 });
    await call(hr, 'put', `/payroll/shops/${owner.shopId}/place`, 200, { state: 'TN', localBodyId: id, version: 3 });
    expect(await missing()).toEqual(['PLACE_OPEN', 'OPENING_TOTALS']);
    await call(hr, 'post', `/payroll/local-bodies/${id}/confirm`, 200, { from: '2026-10-01', amounts: startAmounts, document: 'Notice of the corporation', documentDate: '2026-10-05', version: 4 });
    expect(await missing()).toEqual(['OPENING_TOTALS']);

    expect(await call(hr, 'patch', '/payroll/setup', 409, { ...registration, defaultShopId: null, version: 4 })).toMatchObject({ code: 'CHANGED_MEANWHILE', details: { by: 'The SALES', at: expect.any(String) } });
    expect(await call(hr, 'patch', '/payroll/setup', 400, { ...registration, pfCode: null, defaultShopId: null, version: 5 })).toMatchObject({ details: { field: 'pfCode' } });
    expect(await call(hr, 'delete', `/payroll/local-bodies/${id}?version=5`, 409)).toMatchObject({ code: 'PLACE_IN_USE' });
    expect(await call(hr, 'get', '/payroll/setup?month=2026-09', 400)).toMatchObject({ details: { field: 'month' } });
  });

  it('is started by the Owner alone and with a fresh code, and taken back the same way', async () => {
    if (!E2E_DB_ENABLED) return;
    const { basic, pf } = await ready();
    await pay(asha, basic, 18_000);
    await pay(asha, pf, 1_800);
    const code = (hrCodeAt: Date | null) => prisma.session.updateMany({ where: { userId: owner.user.id }, data: { hrCodeAt } });

    expect(await call(hr, 'post', '/payroll/start', 403, await start())).toMatchObject({ code: 'OWNER_ONLY' });
    for (const token of [accountant, admin]) await call(token, 'post', '/payroll/start', 403, await start());
    await code(null);
    expect(await asOwner('post', '/payroll/start', 403, await start())).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    await code(new Date());
    const refused = await asOwner('post', '/payroll/start', 409, await start({ endOldDeductions: false }));
    expect(refused).toMatchObject({ code: 'NOT_READY', details: { open: [{ code: 'OLD_DEDUCTIONS', text: expect.any(String), link: null }] } });
    expect(await asOwner('post', '/payroll/start', 200, await start())).toMatchObject({ firstMonth: month(1), month: month(1), endedPeople: 1 });
    const [periodYear, periodMonth] = month(1).split('-').map(Number);
    const { id: fullId } = await asOwner('post', '/payroll/runs', 201, { periodYear, periodMonth });
    expect(await asOwner('get', `/payroll/runs/${fullId}`, 200)).toMatchObject({ method: 'FULL', status: 'DRAFT' });

    const { version } = await setup();
    expect(await call(hr, 'delete', `/payroll/start?bringBack=true&version=${version}`, 403)).toMatchObject({ code: 'OWNER_ONLY' });
    await code(null);
    expect(await asOwner('delete', `/payroll/start?bringBack=true&version=${version}`, 403)).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    await code(new Date());
    // In a query "false" is a text like any other.
    expect(await asOwner('delete', `/payroll/start?bringBack=false&version=${version}`, 200)).toMatchObject({ firstMonth: null, endedPeople: null });
    const { id: runId } = await asOwner('post', '/payroll/runs', 201, { periodYear, periodMonth });
    expect(await asOwner('post', `/payroll/runs/${runId}/generate`, 201)).toMatchObject({ netTotal: '18000.00' });
  });

  it('leaves a month before the first one to payroll as it was, up to the payment', async () => {
    if (!E2E_DB_ENABLED) return;
    const { basic, pf } = await ready();
    await pay(asha, basic, 18_000);
    await pay(asha, pf, 1_800);
    await asOwner('post', '/payroll/start', 200, await start());

    const [periodYear, periodMonth] = month(-1).split('-').map(Number);
    const run = `/payroll/runs/${(await call(hr, 'post', '/payroll/runs', 201, { periodYear, periodMonth })).id}`;
    expect(await call(hr, 'post', `${run}/generate`, 201)).toMatchObject({ created: 1, notCalculated: [], netTotal: '16200.00' });
    const [slip] = (await call(hr, 'get', run, 200)).payslips;
    const gift = await call(hr, 'post', `/payroll/payslips/${slip.id}/lines`, 201, { name: 'Gift', type: 'EARNING', amount: 500 });
    await call(hr, 'delete', `/payroll/payslips/lines/${gift.id}`, 200);
    await call(hr, 'post', `${run}/review`, 201, {});
    const { netTotal, reviewedAt, actions } = await asOwner('get', run, 200);
    expect(actions).toEqual(['approve', 'return']);
    await asOwner('post', `${run}/approve`, 201, { expectedNetTotal: netTotal, reviewedAt });
    await call(hr, 'post', `${run}/pay`, 201, { expectedNetTotal: netTotal, paymentReference: 'UTR-1', paymentDate: todayDateString() });
    expect(await asOwner('get', run, 200)).toMatchObject({ status: 'PAID', netTotal: '16200', actions: [] });
    expect((await call(accountant, 'get', '/payroll/runs', 200)).map(({ status }: Json) => status)).toEqual(['PAID']);
  });

  it('is read by whoever sees pay, and changed by nobody who only reads', async () => {
    if (!E2E_DB_ENABLED) return;
    const { basic } = await ready();
    const { places: [{ id }], version } = await asOwner('get', '/payroll/local-bodies', 200);
    const changes: [Method, string, Json?][] = [
      ['patch', '/payroll/setup', {}], ['post', '/payroll/start', {}], ['delete', `/payroll/start?bringBack=true&version=${version}`], ['post', '/payroll/local-bodies', {}],
      ['post', `/payroll/local-bodies/${id}/confirm`, {}], ['delete', `/payroll/local-bodies/${id}?version=${version}`], ['put', `/payroll/shops/${owner.shopId}/place`, {}],
      ['patch', `/payroll/components/${basic.id}`, { kind: 'DEARNESS' }], ['post', '/hr-settings/DAYS_FROM', { value: 'TYPED', from: '2026-10-01', reason: 'x' }],
    ];
    const sees = await login(RoleName.ADMIN, { seesPay: true });
    for (const token of [accountant, sees]) {
      expect(await call(token, 'get', '/payroll/setup', 200)).toMatchObject({ pfRegistered: true, endedPeople: null });
      expect(await call(token, 'get', '/payroll/local-bodies', 200)).toMatchObject({ places: [{ name: 'Chennai' }] });
      for (const [method, path, body] of changes) await call(token, method, path, 403, body);
    }
    for (const path of ['/payroll/setup', '/payroll/local-bodies']) await call(admin, 'get', path, 403);
    for (const [method, path, body] of changes) await call(admin, method, path, 403, body);

    // Each setting asks for a right of its own.
    const keys = async (token: string) => (await call(token, 'get', '/hr-settings', 200)).map(({ key }: Json) => key);
    expect(await keys(accountant)).toEqual(['DAYS_FROM', 'ONE_DAY_PAY', 'CUT_LATE', 'PAY_DAY', 'PAYROLL_APPROVAL']);
    expect(await keys(admin)).toEqual(['NEW_PHONE', 'HR_CONTACT']);
    expect(await keys(sees)).toEqual(['NEW_PHONE', 'HR_CONTACT', 'DAYS_FROM', 'ONE_DAY_PAY', 'CUT_LATE', 'PAY_DAY', 'PAYROLL_APPROVAL']);
    await call(accountant, 'get', '/hr-settings/contacts', 403);
    await flags.setEnabled(owner.companyId, 'hr-payroll', false);
    await call(accountant, 'get', '/hr-settings', 403);
  });

  it('stands in the history for whoever sees pay, and what ends for a hidden person only for the Owner', async () => {
    if (!E2E_DB_ENABLED) return;
    const { basic, pf } = await ready();
    const boss = await hire('Director');
    for (const person of [asha, boss]) {
      await pay(person, basic, 18_000);
      await pay(person, pf, 1_800);
    }
    await asOwner('put', `/employees/${boss.id}/pay-hidden`, 200, { hidden: true });
    expect(await asOwner('post', '/payroll/start', 200, await start())).toMatchObject({ endedPeople: 2 });
    expect(await call(hr, 'get', '/payroll/setup', 200)).toMatchObject({ firstMonth: month(1), endedPeople: null });

    const told = async (token: string, kind = 'pay') => {
      const lines = (await call(token, 'get', `/hr-history?kind=${kind}&take=100`, 200)) as Json[];
      return lines.filter(({ action }) => ['PAY_ENDED', 'PAYROLL_STARTED'].includes(action)).map(({ action, employee }) => [action, employee?.name ?? null].join(' ')).sort();
    };
    const sees = await login(RoleName.ADMIN, { seesPay: true });
    expect(await told(owner.token)).toEqual(['PAYROLL_STARTED ', 'PAY_ENDED Asha', 'PAY_ENDED Director']);
    for (const token of [hr, sees]) expect(await told(token)).toEqual(['PAYROLL_STARTED ', 'PAY_ENDED Asha']);
    for (const kind of ['pay', 'setup']) expect(await told(admin, kind)).toEqual([]);
  });

  it('knows nothing of another company', async () => {
    if (!E2E_DB_ENABLED) return;
    await ready();
    const { places: [{ id }] } = await asOwner('get', '/payroll/local-bodies', 200);
    const mine = owner;
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    for (const feature of PAY_SWITCHES) await flags.setEnabled(owner.companyId, feature, true);
    expect(await setup()).toMatchObject({ version: 0, defaultShopId: null });
    expect(await asOwner('get', '/payroll/local-bodies', 200)).toMatchObject({ places: [], shops: [{ id: owner.shopId }] });
    await asOwner('delete', `/payroll/local-bodies/${id}?version=0`, 404);
    await asOwner('put', `/payroll/shops/${mine.shopId}/place`, 404, { state: 'KA', localBodyId: null, version: 0 });
    expect((await call(mine.token, 'get', '/payroll/local-bodies', 200)).places).toMatchObject([{ id }]);
  });
});
