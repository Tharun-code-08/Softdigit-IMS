import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
/** What the hidden person earns: amounts that are found nowhere else. */
const [PAY, PF] = [73_911, 4_177];
const NET = PAY - PF;

/** The Owner hides somebody's pay: HR and the Accountant find it nowhere, over HTTP on a real database. */
describe('HR role: hidden pay (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: WorkflowContext;
  let hr: string;
  let accountant: string;
  let basic: Json;
  let pf: Json;
  let bonus: Json;
  let boss: Json;
  let worker: Json;
  const env = { MFA_REQUIRED_ROLES: '', SECRET_VAULT_KEYS: `hr1:${Buffer.alloc(32, 1).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: 'hr1' };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    Object.assign(process.env, env);
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    owner = await seedWorkflowMasterData(app);
    await flag('hr-office', true);
    await flag('hr-app-logins', true);
    await openHr(prisma, owner.user.id);
    hr = await login(RoleName.SALES, { isHr: true });
    accountant = await login(RoleName.ACCOUNTANT);
    [basic, pf, bonus] = [await component('BASIC'), await component('PF', 'DEDUCTION'), await component('BONUS')];
    [boss, worker] = [await hire('Director', '9876500001'), await hire('Worker', '9876500002')];
    await pay(boss, basic, PAY);
    await pay(boss, pf, PF);
    await pay(worker, basic, 12_000);
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (app) await app.close();
  });

  const flag = (name: 'hr-office' | 'hr-app-logins', on: boolean) => app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, name, on);
  async function call(token: string, method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, status: number, body?: Json) {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    const res = await (body ? sent.send(body) : sent);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  const asOwner = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, status: number, body?: Json) => call(owner.token, method, path, status, body);
  async function login(role: RoleName, marks: Json = {}) {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `hidden-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: marks });
    const { accessToken } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return accessToken;
  }
  const component = (code: string, type = 'EARNING') => asOwner('post', '/payroll/components', 201, { code, name: code, type });
  const hire = (name: string, phone: string) =>
    asOwner('post', '/employees', 201, { name, phone, employeeCode: `P-${randomUUID().slice(0, 6)}`, joiningDate: '2025-01-01', bankAccountName: name, bankAccountNumber: '500011112222', bankIfsc: 'HDFC0000123', idProofType: 'PAN', idProofNumber: 'ABCDE1234F' });
  const pay = (person: Json, part: Json, amount: number) => asOwner('post', `/payroll/employees/${person.id}/structure`, 201, { componentId: part.id, amount, effectiveFrom: '2026-01-01' });
  const hide = (hidden: boolean, status = 200, person = boss) => asOwner('put', `/employees/${person.id}/pay-hidden`, status, { hidden });
  const openRun = async (periodMonth: number) => `/payroll/runs/${(await asOwner('post', '/payroll/runs', 201, { periodYear: 2026, periodMonth })).id}`;
  async function approve(run: string) {
    const { netTotal, reviewedAt } = await asOwner('get', run, 200);
    await asOwner('post', `${run}/approve`, 201, { expectedNetTotal: netTotal, reviewedAt });
    return netTotal as string;
  }
  async function payOut(run: string) {
    await asOwner('post', `${run}/generate`, 201);
    await asOwner('post', `${run}/review`, 201, {});
    await asOwner('post', `${run}/pay`, 201, { expectedNetTotal: await approve(run), paymentReference: 'UTR-1', paymentDate: '2026-12-01' });
  }
  const history = async (token: string, query = '') => call(token, 'get', `/hr-history?take=100${query}`, 200) as Promise<Json[] & { data?: Json[] }>;
  const lines = async (token: string, query = '') => { const answer = await history(token, query); return (Array.isArray(answer) ? answer : answer.data!) as Json[]; };
  /** Nothing in an answer gives the pay away: not the parts, not the net, not a total with it inside. */
  const expectNoPay = (answer: unknown) => expect(JSON.stringify(answer, (key, value) => (/^(id|.*Id|at|.*At)$/.test(key) ? undefined : value))).not.toMatch(new RegExp([PAY, PF, NET, NET + 12_000, PAY + 12_000].join('|')));

  it('hides it from HR and the Accountant everywhere, and from nobody else', async () => {
    if (!E2E_DB_ENABLED) return;
    const paid = await openRun(10);
    await payOut(paid);
    const draft = await openRun(11);
    await asOwner('post', `${draft}/generate`, 201);
    const slip = (await asOwner('get', draft, 200)).payslips.find((payslip: Json) => payslip.employeeId === boss.id);
    await asOwner('post', `/payroll/payslips/${slip.id}/lines`, 201, { name: 'Gift', type: 'EARNING', amount: 500 });
    const line = (await asOwner('get', `/payroll/employees/${boss.id}/structure`, 200))[0];

    expect(await hide(true)).toEqual({ payHidden: true, removedFromDrafts: [{ runId: draft.split('/').pop(), period: '2026-11', manualLines: 1 }], invitationCancelled: false });

    for (const token of [hr, accountant]) {
      const record = await call(token, 'get', `/employees/${boss.id}`, 200);
      expect(record).toMatchObject({ name: 'Director', payHidden: true });
      for (const field of ['payType', 'basicSalary', 'bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId', 'idProofType', 'idProofNumber', 'payHiddenAt']) expect(record).not.toHaveProperty(field);
      expect(await call(token, 'get', `/payroll/employees/${boss.id}/structure`, 403)).toMatchObject({ code: 'PAY_HIDDEN' });

      // The paid run is from before: its totals are those of the payslips shown.
      const seen = await call(token, 'get', paid, 200);
      expect(seen).toMatchObject({ grossTotal: '12000', netTotal: '12000', deductionsTotal: '0', employeeCount: 1, ownerOnlyCount: 1 });
      expect(seen.payslips.map((payslip: Json) => payslip.employeeId)).toEqual([worker.id]);
      const all = await call(token, 'get', '/payroll/runs', 200);
      expect(all.map((run: Json) => [run.netTotal, run.employeeCount])).toEqual([['12000', 1], ['12000', 1]]);
      expectNoPay([record, seen, all, await call(token, 'get', draft, 200)]);
    }
    expect((await call(accountant, 'get', '/employees', 200)).map((row: Json) => [row.name, row.payHidden])).toEqual([['Director', true], ['Worker', false]]);

    // By the id of a line or a payslip, which they may have kept.
    const refused = async (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: Json) => expect(await call(hr, method, path, 403, body)).toMatchObject({ code: 'PAY_HIDDEN' });
    const old = (await asOwner('get', paid, 200)).payslips.find((payslip: Json) => payslip.employeeId === boss.id);
    await refused('post', `/payroll/employees/${boss.id}/structure`, { componentId: bonus.id, amount: 1 });
    await refused('delete', `/payroll/structure/${line.id}?lastDay=2026-12-31`);
    await refused('post', `/payroll/payslips/${old.id}/lines`, { name: 'X', amount: 1 });
    await refused('delete', `/payroll/payslips/lines/${old.lines[0].id}`);
    await refused('post', `/employees/${boss.id}/reveal`, { field: 'bankAccountNumber' });
    await refused('patch', `/payroll/components/${pf.id}`, { isActive: false, lastDay: '2026-12-31' });
    // A right guess is refused as a wrong one is.
    for (const basicSalary of [null, 1]) await refused('patch', `/employees/${boss.id}`, { basicSalary });
    await refused('patch', `/employees/${boss.id}`, { bankIfsc: 'HDFC0000123' });
    // The rest of the record stays HR's work.
    await call(hr, 'patch', `/employees/${boss.id}`, 200, { designation: 'Head' });

    // The Owner sees everything, and the person in no new run.
    expect(await asOwner('get', `/employees/${boss.id}`, 200)).toMatchObject({ payHidden: true, payType: 'MONTHLY', bankIfsc: 'HDFC0000123' });
    expect(await asOwner('get', paid, 200)).toMatchObject({ netTotal: String(NET + 12_000), employeeCount: 2, ownerOnlyCount: 0 });
    expect(await asOwner('post', `${draft}/generate`, 201)).toMatchObject({ created: 1, removed: [], notCalculated: [], ownerOnlyCount: 1, netTotal: '12000.00' });

    await hide(false);
    expect(await call(hr, 'get', `/employees/${boss.id}`, 200)).toMatchObject({ payHidden: false, payType: 'MONTHLY' });
    expect(await call(accountant, 'get', paid, 200)).toMatchObject({ netTotal: String(NET + 12_000), ownerOnlyCount: 0 });
  });

  it('is not found by subtracting totals of the history, whose pages stay whole', async () => {
    if (!E2E_DB_ENABLED) return;
    const run = await openRun(11);
    await asOwner('post', `${run}/generate`, 201);
    await asOwner('post', `${run}/review`, 201, {});
    // Finished first, or the total would change under whoever approves it.
    expect(await hide(true, 409)).toMatchObject({ code: 'RUN_NOT_FINISHED', details: { periods: ['2026-11'] } });
    await asOwner('post', `${run}/return`, 201, { reason: 'Without the director' });
    await asOwner('post', `/employees/${boss.id}/reveal`, 201, { field: 'bankAccountNumber' });
    await asOwner('patch', `/employees/${boss.id}`, 200, { designation: 'Head', basicSalary: PAY });
    await hide(true);
    await asOwner('post', `${run}/generate`, 201);
    await asOwner('post', `${run}/review`, 201, {});

    const [seen, whole] = [await lines(hr), await lines(owner.token)];
    expectNoPay(seen);
    const runLines = (of: Json[]) => of.filter((line) => line.runId).map((line) => [line.action, line.changes.find((change: Json) => change.field === 'netTotal')?.to ?? null]);
    expect(runLines(seen)).toEqual([['RUN_REVIEW', '12000.00'], ['RUN_RETURNED', null], ['RUN_REVIEW', null]]);
    expect(runLines(whole)).toEqual([['RUN_REVIEW', '12000.00'], ['RUN_RETURNED', `${NET + 12_000}.00`], ['RUN_REVIEW', `${NET + 12_000}.00`]]);

    const ofBoss = (await lines(hr, `&employeeId=${boss.id}`)).map((line) => [line.action, line.changes.map((change: Json) => change.field)]);
    expect(ofBoss).toEqual([['EMPLOYEE_CHANGED', ['designation']], ['EMPLOYEE_ADDED', expect.not.arrayContaining(['payType', 'bankIfsc', 'bankAccountNumber', 'idProofNumber'])]]);
    expect((await lines(owner.token, `&employeeId=${boss.id}`)).map((line) => line.action)).toEqual(['PAY_HIDDEN', 'EMPLOYEE_CHANGED', 'NUMBER_SHOWN', 'PAY_SET', 'PAY_SET', 'EMPLOYEE_ADDED']);

    // A line about nobody, as a pay part that was renamed, is not lost with the hidden ones.
    await asOwner('patch', `/payroll/components/${bonus.id}`, 200, { name: 'Festival bonus' });
    expect((await lines(hr, '&kind=pay')).map((line) => line.action)).toEqual(['COMPONENT_CHANGED', 'PAY_SET']);

    // Page by page the same lines come, none twice and none missing.
    const paged: string[] = [];
    for (let cursor = ''; ; ) {
      const res = await request(app.getHttpServer()).get(`/api/v1/hr-history?take=2${cursor}`).set('Authorization', `Bearer ${hr}`).expect(200);
      const { data, meta } = res.body.data?.data ? res.body.data : res.body;
      paged.push(...data.map((line: Json) => line.id));
      if (!meta.nextCursor) break;
      cursor = `&cursor=${meta.nextCursor}`;
    }
    expect(paged).toEqual((await lines(hr)).map((line) => line.id));
  });

  it('exports the salaries of a paid run through the server: a fresh code, a line in the history, and nobody hidden', async () => {
    if (!E2E_DB_ENABLED) return;
    await asOwner('patch', `/employees/${worker.id}`, 200, { name: '=1+1 "Worker", Meena' });
    const run = await openRun(10);
    await payOut(run);
    await hide(true);
    const get = (token: string, path = run) => request(app.getHttpServer()).get(`/api/v1${path}/export`).set('Authorization', `Bearer ${token}`);
    const file = await get(hr).expect(200);
    expect(file.headers).toMatchObject({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="payroll-2026-10.csv"', 'cache-control': 'no-store' });
    // Excel reads it with its accents, and runs nothing somebody typed as a name.
    expect(file.text.replace(/^\uFEFF/, '').split('\r\n')).toEqual(['Employee number,Name,Gross,Deductions,Net', `${worker.employeeCode},"'=1+1 ""Worker"", Meena",12000,0,12000`, '']);
    expectNoPay(file.text);
    expect((await get(owner.token).expect(200)).text).toContain(`,${PAY},${PF},${NET}`);

    // The day and the reference of the last payment can be those of the hidden person.
    const paidFields = async (token: string) => (await lines(token, '&kind=run')).find((line) => line.action === 'RUN_PAID')!.changes.map((change: Json) => change.field);
    const ofTheRun = ['netTotal', 'paymentReference', 'paymentDate'];
    expect(await paidFields(owner.token)).toEqual(expect.arrayContaining(ofTheRun));
    expect((await paidFields(hr)).filter((field: string) => ofTheRun.includes(field))).toEqual([]);

    // Who, when and how many, without a total.
    const exported = (await lines(hr, '&kind=run')).filter((line) => line.action === 'RUN_EXPORTED');
    expect(exported.map(({ changes }) => changes.map((change: Json) => [change.field, change.to]))).toEqual([[['period', '2026-10'], ['employeeCount', '2']], [['period', '2026-10'], ['employeeCount', '1']]]);
    const logged = await prisma.auditLog.findMany({ where: { companyId: owner.companyId, action: 'EXPORT_REPORT' } });
    expect(logged).toHaveLength(2);
    expectNoPay(logged);

    // Only when it is paid, only for whoever sees salaries, and only with a code typed a moment ago.
    await get(owner.token, await openRun(11)).expect(409);
    await get(await login(RoleName.ADMIN)).expect(403);
    await prisma.session.updateMany({ where: { revokedAt: null }, data: { hrCodeAt: null } });
    for (const token of [hr, owner.token]) expect((await get(token).expect(403)).body.error).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    expect((await lines(owner.token, '&kind=run')).filter((line) => line.action === 'RUN_EXPORTED')).toHaveLength(2);
  });

  it('closes the ways into the login that HR may hold, and only the Owner opens new ones', async () => {
    if (!E2E_DB_ENABLED) return;
    const invite = async (token: string, person: Json) => (await call(token, 'post', '/staff-logins/invite', 200, { employeeIds: [person.id] })).results[0];
    expect(await invite(hr, boss)).toMatchObject({ result: 'INVITED' });
    expect(await hide(true)).toMatchObject({ invitationCancelled: true });
    expect(await prisma.staffLogin.count({ where: { employeeId: boss.id } })).toBe(0);
    expect(await invite(hr, boss)).toMatchObject({ result: 'NOT_INVITED', reason: 'PAY_HIDDEN' });
    expect(await invite(hr, worker)).toMatchObject({ result: 'INVITED' });
    expect(await invite(owner.token, boss)).toMatchObject({ result: 'INVITED' });

    // The code signs in as the person; the number and the link decide who can.
    const shown = (token: string, status: number) => call(token, 'post', `/staff-logins/${boss.id}/code`, status);
    expect(await shown(hr, 403)).toMatchObject({ code: 'PAY_HIDDEN' });
    await shown(owner.token, 200);
    expect(await call(hr, 'patch', `/employees/${boss.id}`, 403, { phone: '9876500009' })).toMatchObject({ code: 'PAY_HIDDEN' });
    await asOwner('patch', `/employees/${boss.id}`, 200, { phone: '9876500009' });

    // On the Users page an Admin gives the linked login no email or password of their own.
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.STAFF } });
    const linked = await prisma.user.create({ data: { name: 'Director', email: `${randomUUID()}@no-email.invalid`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.employee.update({ where: { id: boss.id }, data: { userId: linked.id } });
    const admin = await login(RoleName.ADMIN);
    // Nor by freeing the login: somebody who left, and whose number goes to a colleague.
    await prisma.staffLogin.updateMany({ where: { employeeId: boss.id }, data: { phoneE164: '+919876500009', userId: linked.id, joinedAt: new Date() } });
    await prisma.employee.update({ where: { id: boss.id }, data: { status: 'EXITED', exitDate: new Date('2026-12-01') } });
    await call(hr, 'patch', `/employees/${worker.id}`, 200, { phone: '9876500009' });
    expect(await invite(hr, worker)).toMatchObject({ result: 'NOT_INVITED', reason: 'PAY_HIDDEN' });
    const takeOver = { roleId: 'VIEWER', email: `mine-${randomUUID().slice(0, 8)}@e2e.local`, password: 'Admin-chosen-1' };
    expect(await call(admin, 'patch', `/users/${linked.id}`, 403, takeOver)).toMatchObject({ code: 'PAY_HIDDEN' });
    await asOwner('patch', `/users/${linked.id}`, 200, { roleId: 'VIEWER', email: `own-${randomUUID().slice(0, 8)}@e2e.local` });
  });

  it('ends a sign-in that began with a code from HR, and no other', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.STAFF } });
    const linked = await prisma.user.create({ data: { name: 'Director', email: `${randomUUID()}@no-email.invalid`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.employee.update({ where: { id: boss.id }, data: { userId: linked.id } });
    const session = (authMethod: string) => prisma.session.create({ data: { userId: linked.id, refreshHash: 'x', authMethod, activeCompanyId: owner.companyId } });
    const [byCode, byNumber] = [await session('hr_code'), await session('phone')];
    await hide(true);
    const revoked = async (id: string) => (await prisma.session.findUniqueOrThrow({ where: { id } })).revokedAt !== null;
    expect([await revoked(byCode.id), await revoked(byNumber.id)]).toEqual([true, false]);

    // Also when HR had taken the login off the record before.
    await prisma.staffLogin.create({ data: { companyId: owner.companyId, employeeId: worker.id, phoneE164: '+919876500002', userId: linked.id, joinedAt: new Date(), expiresAt: new Date() } });
    const kept = await session('hr_code');
    await hide(true, 200, worker);
    expect(await revoked(kept.id)).toBe(true);
    await hide(false, 200, worker);
    // The login joined on the colleague's record and is linked to the hidden one: no code by that way either.
    expect(await call(hr, 'post', `/staff-logins/${worker.id}/code`, 403)).toMatchObject({ code: 'PAY_HIDDEN' });
    await asOwner('post', `/staff-logins/${worker.id}/code`, 200);
  });

  it('is the Owner’s to set, needs the switch and a fresh code, and counts with the switch off', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await call(hr, 'put', `/employees/${boss.id}/pay-hidden`, 403, { hidden: true })).toMatchObject({ code: 'OWNER_ONLY' });
    await call(accountant, 'put', `/employees/${boss.id}/pay-hidden`, 403, { hidden: true });
    await asOwner('put', `/employees/${randomUUID()}/pay-hidden`, 404, { hidden: true });
    await prisma.session.updateMany({ where: { userId: owner.user.id }, data: { hrCodeAt: null } });
    expect(await hide(true, 403)).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    await openHr(prisma, owner.user.id);

    await hide(true);
    const { payHiddenAt } = await prisma.employee.findUniqueOrThrow({ where: { id: boss.id } });
    // Again changes nothing: the first date says which totals held this pay.
    await prisma.staffLogin.create({ data: { companyId: owner.companyId, employeeId: boss.id, phoneE164: '+919876500001', invitedById: owner.user.id, expiresAt: new Date(Date.now() + 3_600_000) } });
    expect(await hide(true)).toEqual({ payHidden: true, removedFromDrafts: [], invitationCancelled: false });
    expect(await prisma.staffLogin.count({ where: { employeeId: boss.id } })).toBe(1);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: boss.id } })).payHiddenAt).toEqual(payHiddenAt);

    await flag('hr-office', false);
    expect(await call(accountant, 'get', `/payroll/employees/${boss.id}/structure`, 403)).toMatchObject({ code: 'PAY_HIDDEN' });
    expect(await hide(true, 403, worker)).toMatchObject({ code: 'HR_NOT_AVAILABLE' });
    await hide(false);
    await call(accountant, 'get', `/payroll/employees/${boss.id}/structure`, 200);
  });

  it('lets only the Owner go on with a run that an older server built with hidden pay in it', async () => {
    if (!E2E_DB_ENABLED) return;
    const run = await openRun(11);
    await asOwner('post', `${run}/generate`, 201);
    await asOwner('post', `${run}/review`, 201, {});
    await prisma.employee.update({ where: { id: boss.id }, data: { payHiddenAt: new Date(Date.now() - 3_600_000) } });
    const seen = await call(hr, 'get', run, 200);
    expect(seen).toMatchObject({ actions: [], netTotal: '12000', outOfDate: true });
    expect(await call(hr, 'post', `${run}/return`, 403, { reason: 'Back please' })).toMatchObject({ code: 'PAY_HIDDEN' });
    expectNoPay([seen, await lines(hr)]);
    await asOwner('post', `${run}/return`, 201, { reason: 'Built by the old server' });
    expectNoPay(await lines(hr));
    // Building it again takes the hidden pay out, for HR too.
    expect(await call(hr, 'post', `${run}/generate`, 201)).toMatchObject({ created: 1, netTotal: '12000.00', removed: [{ employeeId: boss.id }] });
    expectNoPay(await lines(hr));
  });

  it('keeps to one order when hiding meets a run or an invitation in the same moment', async () => {
    if (!E2E_DB_ENABLED) return;
    const run = await openRun(11);
    for (let round = 0; round < 3; round += 1) {
      await Promise.all([
        hide(true),
        request(app.getHttpServer()).post(`/api/v1${run}/generate`).set('Authorization', `Bearer ${owner.token}`),
        request(app.getHttpServer()).post('/api/v1/staff-logins/invite').set('Authorization', `Bearer ${hr}`).send({ employeeIds: [boss.id] }),
      ]);
      expect(await prisma.payslip.count({ where: { employeeId: boss.id } })).toBe(0);
      expect(await prisma.staffLogin.count({ where: { employeeId: boss.id } })).toBe(0);
      await hide(false);
    }
  });
});
