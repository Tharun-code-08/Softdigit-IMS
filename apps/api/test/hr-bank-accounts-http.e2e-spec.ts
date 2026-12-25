import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { saveSecret } from '../src/modules/employees/employee-secrets';
import { formatDay } from '../src/modules/payroll/pay-lines';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { decideCovers, PAY_SWITCHES, payReady } from './helpers/pay-ready';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

const [A, B, C] = ['500011112222', '600033334444', '700055556666'];
/** A day in India, counted from today. */
const day = (later: number) => formatDay(new Date(Date.parse(todayDateString()) + later * 86_400_000));

/** Bank accounts by date over real HTTP, with every guard of the server. The rules: hr-bank-accounts.e2e-spec.ts. */
describe('Bank accounts of employees over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let owner: WorkflowContext;
  let hr: { id: string; token: string };
  let asha: Json;
  /** Every answer of a test, to look for account numbers in it. */
  let answers: string[];
  const saved = Object.fromEntries(['MFA_REQUIRED_ROLES', 'SECRET_VAULT_KEYS', 'SECRET_VAULT_ACTIVE_KEY'].map((key) => [key, process.env[key]]));
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    process.env.SECRET_VAULT_KEYS = `bank1:${Buffer.alloc(32, 7).toString('base64')}`;
    process.env.SECRET_VAULT_ACTIVE_KEY = 'bank1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    flags = app.get(FeatureFlagsService, { strict: false });
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    answers = [];
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    for (const feature of PAY_SWITCHES) await flags.setEnabled(owner.companyId, feature, true);
    // Works for HR beside a role that is kept to one shop.
    hr = await login(RoleName.SALES, { isHr: true });
    asha = await hire('Asha', { bankAccountName: 'Asha', bankAccountNumber: A, bankIfsc: 'HDFC0000123' });
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (app) await app.close();
  });

  async function login(role: RoleName, marks: Json = {}): Promise<{ id: string; token: string }> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `bank-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: marks });
    const { accessToken: token } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return { id, token };
  }
  async function call(token: string, method: Method, path: string, status: number, body?: Json) {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    const res = await (body ? sent.send(body) : sent);
    answers.push(res.text);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  const asOwner = (method: Method, path: string, status: number, body?: Json) => call(owner.token, method, path, status, body);
  const hire = (name: string, more: Json = {}) => asOwner('post', '/employees', 201, { name, employeeCode: `B-${randomUUID().slice(0, 6)}`, shopId: owner.shopId, ...more });
  const path = (person: Json) => `/payroll/employees/${person.id}/bank-accounts`;
  const get = (person: Json, token = hr.token, status = 200) => call(token, 'get', path(person), status);
  const version = async (person: Json) => (await prisma.employee.findUniqueOrThrow({ where: { id: person.id } })).recordVersion;
  const NONE = { holder: null, account: null, ifsc: null };
  const enter = async (person: Json, more: Json = {}, token = hr.token, status = 200) =>
    call(token, 'post', path(person), status, { way: 'BANK', from: day(1), holder: 'Asha Raman', account: B, ifsc: 'ICIC0000456', version: await version(person), ...more });
  const takeBack = async (person: Json, lineId: string, token = hr.token, status = 200) => call(token, 'delete', `${path(person)}/${lineId}?version=${await version(person)}`, status);
  const shown = ({ lines }: Json) => lines.map(({ state, from, account }: Json) => [state, from, account ?? 'none'].join(' '));

  it('is closed until the new payroll is switched on, and the record is saved as before', async () => {
    if (!E2E_DB_ENABLED) return;
    await flags.setEnabled(owner.companyId, 'hr-payroll', false);
    expect(await get(asha, owner.token, 403)).toMatchObject({ code: 'PAYROLL_OFF' });
    expect(await enter(asha, {}, owner.token, 403)).toMatchObject({ code: 'PAYROLL_OFF' });
    expect(await takeBack(asha, randomUUID(), owner.token, 403)).toMatchObject({ code: 'PAYROLL_OFF' });
    expect(await asOwner('patch', `/employees/${asha.id}`, 200, { bankAccountNumber: B })).toMatchObject({ bankAccountNumber: '•••• 4444', bankIfsc: 'HDFC0000123' });
    expect(await prisma.hrBankAccount.count({ where: { employeeId: asha.id } })).toBe(2);
  });

  it('HR enters an account from a coming day on, sees all of them, and takes one back', async () => {
    if (!E2E_DB_ENABLED) return;
    const { name } = await prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } });
    const first = { id: expect.any(String), way: 'BANK', state: 'CURRENT', from: day(0), holder: 'Asha', account: '•••• 2222', ifsc: 'HDFC0000123', upi: null, by: name, at: expect.any(String) };
    expect(await get(asha)).toEqual({ version: 1, canChange: true, yes: 'NOT_NEEDED', lines: [first], waits: false, changes: [] });
    const coming = { ...first, state: 'COMING', from: day(1), holder: 'Asha Raman', account: '•••• 4444', ifsc: 'ICIC0000456', by: 'The SALES' };
    const answer = await enter(asha, { ifsc: 'icic0000456' });
    expect(answer).toEqual({ version: 2, canChange: true, yes: 'NOT_NEEDED', lines: [coming, first], waits: false, changes: [] });
    expect(await asOwner('get', `/employees/${asha.id}`, 200)).toMatchObject({ bankAccountNumber: '•••• 2222', version: 2 });
    // The page of the person was opened before.
    expect(await asOwner('patch', `/employees/${asha.id}`, 409, { phone: '9000000161', version: 1 })).toMatchObject({ code: 'CHANGED_MEANWHILE', details: { by: 'The SALES' } });

    expect(shown(await takeBack(asha, answer.lines[0].id))).toEqual([`CURRENT ${day(0)} •••• 2222`]);
    expect(await takeBack(asha, answer.lines[0].id, hr.token, 404)).toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
    expect(await takeBack(asha, answer.lines[1].id, hr.token, 409)).toMatchObject({ code: 'ACCOUNT_HAS_STARTED' });
    await call(hr.token, 'post', path(asha), 200, { way: 'UPI', from: day(0), upi: 'asha@bank', version: 3 });
    await enter(asha, { from: day(0), account: C });
    expect(await asOwner('get', `/employees/${asha.id}`, 200)).toMatchObject({ bankAccountName: 'Asha Raman', bankAccountNumber: '•••• 6666', bankIfsc: 'ICIC0000456', upiId: 'asha@bank' });
    expect(await asOwner('post', `/employees/${asha.id}/reveal`, 201, { field: 'bankAccountNumber' })).toEqual({ value: C });
    answers.pop();

    // A whole number stands in no answer, no line of the history, no log and no error.
    const kept = [
      await prisma.hrHistory.findMany({ where: { employeeId: asha.id } }), await prisma.auditLog.findMany({ where: { companyId: owner.companyId } }), await prisma.hrOwnerAlert.findMany({ where: { companyId: owner.companyId } }),
      await prisma.hrBankAccount.findMany({ where: { employeeId: asha.id } }), await prisma.employee.findMany({ where: { id: asha.id } }),
    ];
    expect(JSON.stringify([kept, answers])).not.toMatch(new RegExp([A, B, C].join('|')));
    const [log] = await prisma.auditLog.findMany({ where: { entityId: asha.id, entityType: 'EMPLOYEE' }, orderBy: { createdAt: 'desc' }, skip: 1, take: 1 });
    expect(log.newValues).toEqual({ event: 'BANK_ACCOUNT_SET', changedFields: ['bankAccountName', 'bankAccountNumber', 'bankIfsc', 'from'] });
  });

  it('is for the Owner and HR alone, with a fresh code, and nobody but the Owner changes their own', async () => {
    if (!E2E_DB_ENABLED) return;
    const { lines: [{ id }] } = await enter(asha);
    const others = [await login(RoleName.ACCOUNTANT), await login(RoleName.ADMIN), await login(RoleName.ADMIN, { seesPay: true }), await login(RoleName.SALES)];
    for (const { token } of others) {
      await get(asha, token, 403);
      await enter(asha, {}, token, 403);
      await takeBack(asha, id, token, 403);
    }
    await prisma.employee.update({ where: { id: asha.id }, data: { userId: hr.id } });
    expect(await get(asha)).toMatchObject({ canChange: false, lines: [{ state: 'COMING' }, { state: 'CURRENT' }] });
    expect(await enter(asha, {}, hr.token, 403)).toMatchObject({ code: 'OWN_RECORD' });
    expect(await takeBack(asha, id, hr.token, 403)).toMatchObject({ code: 'OWN_RECORD' });

    await prisma.session.updateMany({ where: { userId: owner.user.id }, data: { hrCodeAt: null } });
    await get(asha, owner.token);
    expect(await enter(asha, {}, owner.token, 403)).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    expect(await takeBack(asha, id, owner.token, 403)).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    await openHr(prisma, owner.user.id);
    await takeBack(asha, id, owner.token);
  });

  it('of a hidden person only the Owner sees and changes anything', async () => {
    if (!E2E_DB_ENABLED) return;
    const { lines: [{ id }] } = await enter(asha);
    await asOwner('put', `/employees/${asha.id}/pay-hidden`, 200, { hidden: true });
    expect(await get(asha, hr.token, 403)).toMatchObject({ code: 'PAY_HIDDEN' });
    expect(await enter(asha, {}, hr.token, 403)).toMatchObject({ code: 'PAY_HIDDEN' });
    expect(await takeBack(asha, id, hr.token, 403)).toMatchObject({ code: 'PAY_HIDDEN' });
    await takeBack(asha, id, owner.token);
    const told = async (token: string) => ((await call(token, 'get', `/hr-history?employeeId=${asha.id}`, 200)) as Json[]).filter(({ action }) => action.startsWith('BANK_')).length;
    expect([await told(owner.token), await told(hr.token)]).toEqual([2, 0]);
  });

  it('stands in the history for whoever may see bank details, and the Owner is told', async () => {
    if (!E2E_DB_ENABLED) return;
    await enter(asha);
    const { id: componentId } = await prisma.salaryComponent.create({ data: { companyId: owner.companyId, code: 'BASIC', name: 'Basic pay', kind: 'BASIC', wageGroup: 'FULL' } });
    await call(hr.token, 'post', `/payroll/employees/${asha.id}/structure`, 201, { componentId, amount: 18_000, reason: 'New contract' });
    const sees = await login(RoleName.ADMIN, { seesPay: true });
    const actions = async (token: string) => ((await call(token, 'get', '/hr-history?take=100', 200)) as Json[]).map(({ action }) => action).filter((action) => ['BANK_ACCOUNT_SET', 'PAY_SET'].includes(action)).sort();
    expect(await actions(hr.token)).toEqual(['BANK_ACCOUNT_SET', 'PAY_SET']);
    expect(await actions(sees.token)).toEqual(['PAY_SET']);
    const [line] = (await call(hr.token, 'get', '/hr-history?kind=employee', 200)) as Json[];
    expect(line).toMatchObject({ action: 'BANK_ACCOUNT_SET', by: 'The SALES', employee: { name: 'Asha' } });
    expect(line.changes).toEqual([
      { field: 'bankAccountName', from: 'Asha', to: 'Asha Raman' }, { field: 'bankAccountNumber', from: '•••• 2222', to: '•••• 4444' }, { field: 'bankIfsc', from: 'HDFC0000123', to: 'ICIC0000456' }, { field: 'from', from: null, to: day(1) },
    ]);
    expect(await prisma.hrOwnerAlert.count({ where: { companyId: owner.companyId, kind: 'BANK', marked: true, history: { action: 'BANK_ACCOUNT_SET' } } })).toBe(1);
  });

  it('needs the yes of the person where it is asked for, but not to end or take back an account', async () => {
    if (!E2E_DB_ENABLED) return;
    await flags.setEnabled(owner.companyId, 'hr-notice', true);
    const bala = await hire('Bala');
    const onList = async () => (await asOwner('get', `/hr-notice/people/${bala.id}`, 200)).hasAccount;
    expect(await get(bala)).toMatchObject({ yes: 'MISSING', lines: [] });
    expect((await enter(bala, {}, hr.token, 409)).message).toBe('Publish the privacy notice first. Then record the yes of this person, and enter the account after that.');
    await asOwner('put', '/hr-notice/draft', 200, { text: 'What we keep', textTamil: null, bankText: 'To pay your salary.', bankTextTamil: null, contactName: 'Meena Raman', contactReach: '+91 90000 00161' });
    const { id: noticeId } = await asOwner('post', '/hr-notice/publish', 201, { from: day(0) });
    const signed = (bank: 'YES' | 'NO') => asOwner('post', '/hr-notice/paper', 200, { employeeId: bala.id, noticeId, notice: false, bank, signedOn: day(0) });
    expect(await enter(bala, {}, hr.token, 409)).toMatchObject({ code: 'BANK_YES_MISSING', message: 'This person has not said yes to the present text about the bank account. Record the yes first, then enter the account.' });

    await signed('YES');
    expect(await onList()).toBe(false);
    expect(await enter(bala)).toMatchObject({ yes: 'GIVEN', lines: [{ state: 'COMING' }] });
    // Their record has no account yet, but who says no now must be seen by HR.
    expect(await onList()).toBe(true);
    await signed('NO');
    const { yes, lines } = await get(bala);
    expect(yes).toBe('MISSING');
    expect(await enter(bala, { from: day(2), account: C }, hr.token, 409)).toMatchObject({ code: 'BANK_YES_MISSING' });
    expect(shown(await enter(bala, { ...NONE, from: day(2) }))).toEqual([`COMING ${day(2)} none`, `COMING ${day(1)} •••• 4444`]);
    expect(shown(await takeBack(bala, lines[0].id))).toEqual([`COMING ${day(2)} none`]);
    expect(await onList()).toBe(false);
  });

  it('the start of the new payroll takes over what an older server wrote', async () => {
    if (!E2E_DB_ENABLED) return;
    const { basic } = await payReady(prisma, flags, { ...owner, userId: owner.user.id });
    await call(hr.token, 'post', `/payroll/employees/${asha.id}/structure`, 201, { componentId: basic.id, amount: 18_000, effectiveFrom: '2026-01-01', reason: 'New contract' });
    await saveSecret(prisma, { companyId: owner.companyId, employeeId: asha.id }, 'BANK_ACCOUNT', C);
    const firstMonth = formatDay(new Date(Date.UTC(Number(day(0).slice(0, 4)), Number(day(0).slice(5, 7)), 1))).slice(0, 7);
    await decideCovers(prisma, { companyId: owner.companyId, userId: owner.user.id }, firstMonth);
    await asOwner('post', '/payroll/start', 200, { firstMonth, endOldDeductions: false, deleteDrafts: false, version: 1 });
    const { lines } = await get(asha);
    expect(shown({ lines })).toEqual([`CURRENT ${day(0)} •••• 6666`, `PAST ${day(0)} •••• 2222`]);
    expect(lines[0].by).toBeNull();
  });

  it('knows nothing of another company', async () => {
    if (!E2E_DB_ENABLED) return;
    const { lines: [{ id }] } = await enter(asha);
    const mine = owner;
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    for (const feature of PAY_SWITCHES) await flags.setEnabled(owner.companyId, feature, true);
    await get(asha, owner.token, 404);
    await enter(asha, {}, owner.token, 404);
    await takeBack(asha, id, owner.token, 404);
    // Their own person with the line of somebody else.
    expect(await takeBack(await hire('Bala'), id, owner.token, 404)).toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
    expect(shown(await get(asha, mine.token))).toEqual([`COMING ${day(1)} •••• 4444`, `CURRENT ${day(0)} •••• 2222`]);
  });
});
