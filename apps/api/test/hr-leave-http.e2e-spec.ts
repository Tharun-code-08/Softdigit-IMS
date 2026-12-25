import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { type Prisma, RoleName } from '@prisma/client';
import request = require('supertest');
import * as XLSX from 'xlsx';
import { FeatureFlagsService, type WorkflowFeature } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { LeaveCreditsProcessor } from '../src/modules/hr-leave/leave-credits.jobs';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** Leave over real HTTP, with every guard of the server and today's date. The rules: hr-leave-days.e2e-spec.ts. */
describe('Leave over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: WorkflowContext;
  let asha: string;
  const env = { MFA_REQUIRED_ROLES: '', SECRET_VAULT_KEYS: `hr1:${Buffer.alloc(32, 1).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: 'hr1' };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  jest.setTimeout(180_000);

  /** Today in India, where the company is, and the first of its month, with which the leave year starts here. */
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const from = `${today.slice(0, 7)}-01`;
  const year = Number(today.slice(0, 4));

  const flag = (name: WorkflowFeature, on: boolean, companyId = owner.companyId) => app.get(FeatureFlagsService, { strict: false }).setEnabled(companyId, name, on);
  const send = (method: Method, path: string, body?: Json, token = owner.token) => request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);
  const read = async <T = Json>(path: string, token = owner.token) => unwrap<T>((await send('get', path, undefined, token).expect(200)).body) as T;
  const answer = async (sent: request.Test) => {
    const { status, body } = await sent;
    return [status, body.error?.code, body.error?.details?.field].filter(Boolean).join(' ');
  };
  const upload = (what: 'check' | 'save', file: Buffer, fields: Record<string, string> = {}, token = owner.token) => {
    const sent = request(app.getHttpServer()).post(`/api/v1/hr-leave/opening/${what}`).set('Authorization', `Bearer ${token}`).attach('file', file, 'opening.xlsx');
    for (const [field, value] of Object.entries(fields)) sent.field(field, value);
    return sent;
  };
  const template = async (token = owner.token) => (await request(app.getHttpServer()).get('/api/v1/hr-leave/opening/template').set('Authorization', `Bearer ${token}`).buffer(true).parse((res, done) => {
    const parts: Buffer[] = [];
    res.on('data', (part: Buffer) => parts.push(part)).on('end', () => done(null, Buffer.concat(parts)));
  }).expect(200)).body as Buffer;
  const hire = async (name: string, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) =>
    (await prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: `L-${randomUUID().slice(0, 8)}`, name, shopId: owner.shopId, joiningDate: new Date('2020-01-01'), ...more } })).id;
  async function login(role: RoleName, marks: Json = {}) {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `leave-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: marks });
    const { accessToken } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return { id, token: accessToken as string };
  }
  const RULES = { credit: 'NONE', days: 0, afterMonths: 0, joining: 'ALL', carryOver: null, halfDays: true, forWhom: [], onlyHr: false };
  const line = (typeId: string, more: Json = {}) => ({ key: randomUUID(), typeId, days: 1, day: today, reason: 'Agreed', ...more });

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    Object.assign(process.env, env);
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    asha = await hire('Asha Rao');
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (app) await app.close();
  });

  it('is closed until it and what it needs are switched on, and says so', async () => {
    if (!E2E_DB_ENABLED) return;
    const off = { available: false, from: null, yearStart: 1 };
    for (const feature of ['hr-leave', 'hr-people', 'hr-attendance'] as const) {
      expect(await read('/hr-leave/available')).toEqual(off);
      expect(await answer(send('get', '/hr-leave/types'))).toBe('403 NOT_SWITCHED_ON');
      await flag(feature, true);
    }
    expect(await read('/hr-leave/available')).toEqual({ ...off, available: true });
    expect(await answer(send('get', '/hr-leave/balances'))).toBe('403 LEAVE_OFF');
  });

  it('goes from the types over the first day and a file to the balances, a line by hand and the history', async () => {
    if (!E2E_DB_ENABLED) return;
    const openingLine = async () => (await read<Json[]>('/hr-setup-list')).find(({ key }) => key === 'openingBalances');
    expect(await openingLine()).toEqual({ key: 'openingBalances', group: 'LEAVE', state: 'MISSING', count: 0, text: 'Leave has no first day yet.', to: '/hr/settings/leave' });
    const types = await read<Json[]>('/hr-leave/types');
    expect(types.map(({ name, people }) => [name, people])).toEqual([['Earned leave', 1], ['Casual leave', 1], ['Sick leave', 1], ['Leave without pay', 1]]);
    const casual = types[1].id;
    const owed = unwrap<Json>((await send('post', '/hr-leave/types', { ...RULES, key: randomUUID(), kind: 'DAY_OFF_OWED', name: 'Day off owed', shortName: 'Owed', validFrom: from }).expect(201)).body)!;
    expect(unwrap<Json>((await send('patch', `/hr-leave/types/${owed.id}`, { shortName: 'Days owed', version: 1 }).expect(200)).body)).toMatchObject({ shortName: 'Days owed', version: 2 });
    const rules = unwrap<Json>((await send('post', `/hr-leave/types/${casual}/versions`, { ...RULES, credit: 'YEARLY', days: 15, carryOver: 0, validFrom: `${year + 1}-01-01` }).expect(201)).body)!;
    expect(unwrap<Json>((await send('delete', `/hr-leave/types/${casual}/versions/${rules.versions[0].id}?version=${rules.version}`).expect(200)).body)!.versions).toHaveLength(1);

    const yearStart = Number(from.slice(5, 7));
    for (const [key, value] of [['LEAVE_YEAR_START', yearStart], ['LEAVE_FROM', from]]) await send('post', `/hr-settings/${key}`, { value, from: today, reason: 'Leave starts here' }).expect(201);
    expect(await read('/hr-leave/available')).toEqual({ available: true, from, yearStart });
    expect(await openingLine()).toMatchObject({ state: 'MISSING', count: 1, text: 'Asha Rao has no opening balance.', to: `/hr/leave/balances?open=${asha}` });
    await hire('Bala Kumar');
    expect(await openingLine()).toMatchObject({ count: 2, text: 'Asha Rao and Bala Kumar have no opening balance.', to: '/hr/leave/balances/import' });

    const book = XLSX.read(await template(), { type: 'buffer' });
    const sheet = book.Sheets['Opening balances'];
    XLSX.utils.sheet_add_aoa(sheet, [[4, 1.5]], { origin: 'C2' });
    const file = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const checked = unwrap<Json>((await upload('check', file).expect(200)).body)!;
    expect(checked).toMatchObject({ people: 2, errors: 0 });
    expect(unwrap((await upload('save', file, { checked: checked.checked, key: randomUUID() }).expect(200)).body)).toEqual({ people: 2, changed: 2 });
    expect(await openingLine()).toMatchObject({ state: 'DONE', text: 'Everybody has one.', to: '/hr/leave/balances' });
    expect((await read<Json[]>('/hr-settings')).filter(({ key }) => key.startsWith('LEAVE')).map(({ whoMayChange }) => whoMayChange)).toEqual(['NOBODY', 'NOBODY']);

    const { body } = await send('get', '/hr-leave/balances?search=asha&take=5').expect(200);
    expect(body).toMatchObject({ success: true, meta: { nextCursor: null, limit: 5, hasMore: false }, data: [{ employeeId: asha, name: 'Asha Rao', shop: { id: owner.shopId } }] });
    const numbers = (of: Json) => Object.fromEntries(of.balances.map(({ shortName, left }: Json) => [shortName, left]));
    expect(numbers(body.data[0])).toEqual({ Earned: 16, Casual: 13.5, Sick: 12, 'Days owed': 0, Unpaid: null });

    // The job writes down what the page shows, and changes no number.
    await app.get(LeaveCreditsProcessor, { strict: false }).process({ name: 'hr-leave-credits-hourly' });
    expect((await read(`/hr-leave/balances/${asha}?year=${year}`)).lines.filter(({ kind }: Json) => kind === 'CREDIT').map(({ id, by }: Json) => [typeof id, by])).toEqual(Array(3).fill(['string', null]));
    const after = unwrap<Json>((await send('post', `/hr-leave/balances/${asha}/lines`, line(casual, { days: -0.5, reason: 'Half a day before Pongal' })).expect(201)).body)!;
    expect(numbers(after)).toMatchObject({ Casual: 13 });
    const corrected = unwrap<Json>((await send('put', `/hr-leave/opening/${asha}`, { days: [{ typeId: casual, days: 2, was: 1.5 }] }).expect(200)).body)!;
    expect(numbers(corrected)).toMatchObject({ Casual: 13.5 });
    expect((await send('put', `/hr-leave/opening/${asha}`, { days: [{ typeId: casual, days: 'two', was: 2 }] }).expect(400)).body.error).toMatchObject({ code: 'BAD_REQUEST', details: { field: 'days', typeId: casual } });

    const history = await read<Json[]>(`/hr-history?kind=leave&employeeId=${asha}`);
    expect(history.map(({ action, by, reason }) => [action, by, reason])).toEqual([
      ['LEAVE_OPENING_SET', expect.any(String), null], ['LEAVE_DAYS_ADJUSTED', expect.any(String), 'Half a day before Pongal'], ['LEAVE_OPENING_SET', expect.any(String), 'From an Excel file'],
    ]);
  });

  it('leave is recorded, listed, shown in the calendar, changed and cancelled', async () => {
    if (!E2E_DB_ENABLED) return;
    const [{ id: casual }] = (await read<Json[]>('/hr-leave/types')).filter(({ kind }) => kind === 'CASUAL');
    const day = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
    const dates = { from: day, to: day, part: 'WHOLE', reason: 'Family wedding', preview: false };
    const { done, results: [{ requestId }] } = unwrap<Json>((await send('post', '/hr-leave/requests', { ...dates, key: randomUUID(), employeeIds: [asha], typeId: casual }).expect(201)).body)!;
    expect(done).toBe(1);
    const { body } = await send('get', '/hr-leave/requests?status=APPROVED').expect(200);
    expect(body).toMatchObject({ success: true, meta: { hasMore: false }, data: [{ id: requestId, name: 'Asha Rao', days: 1 }] });
    expect((await read(`/hr-leave/calendar?month=${day.slice(0, 7)}`)).people[0]).toMatchObject({ name: 'Asha Rao', leave: [{ date: day, half: 'FIRST' }, { date: day, half: 'SECOND' }] });
    expect((await read(`/hr-leave/away?date=${day}`)).people).toMatchObject([{ name: 'Asha Rao', why: 'LEAVE', part: 'WHOLE' }]);
    expect(unwrap<Json>((await send('post', `/hr-leave/requests/${requestId}/change`, { ...dates, part: 'FIRST', version: 1 }).expect(201)).body)).toMatchObject({ days: 0.5 });
    expect(await answer(send('post', `/hr-leave/requests/${requestId}/cancel`, { version: 1, reason: 'Off' }))).toBe('409 CHANGED_MEANWHILE');
    expect(unwrap((await send('post', `/hr-leave/requests/${requestId}/cancel`, { version: 2, reason: 'Off' }).expect(201)).body)).toEqual({ ok: true });
    expect(await read(`/hr-leave/requests/${requestId}`)).toMatchObject({ status: 'CANCELLED', canChange: false, steps: [{ kind: 'RECORDED' }, { kind: 'CHANGED' }, { kind: 'CANCELLED' }] });
  });

  it('is for the Owner and HR, and nobody but the Owner changes their own', async () => {
    if (!E2E_DB_ENABLED) return;
    const [{ id: casual }] = (await read<Json[]>('/hr-leave/types')).filter(({ kind }) => kind === 'CASUAL');
    const calls = (token: string, person: string): [string, () => request.Test][] => [
      ['types', () => send('get', '/hr-leave/types', undefined, token)], ['rename', () => send('patch', `/hr-leave/types/${casual}`, {}, token)], ['list', () => send('get', '/hr-leave/balances', undefined, token)],
      ['person', () => send('get', `/hr-leave/balances/${person}`, undefined, token)], ['line', () => send('post', `/hr-leave/balances/${person}/lines`, line(casual), token)],
      ['opening', () => send('put', `/hr-leave/opening/${person}`, { days: [{ typeId: casual, days: 1, was: null }] }, token)], ['template', () => send('get', '/hr-leave/opening/template', undefined, token)],
    ];
    const answers = async (token: string, person = asha) => {
      const all: string[] = [];
      for (const [name, sent] of calls(token, person)) all.push(`${name} ${await answer(sent())}`);
      return all;
    };
    const allowed = ['types 200', 'rename 200', 'list 200', 'person 200', 'line 201', 'opening 409 CHANGED_MEANWHILE', 'template 200'];
    const closed = (code: string) => allowed.map((one) => `${one.split(' ')[0]} ${code}`);
    // Without the HR role an Admin does the work of HR, but not for themselves.
    const admin = await login(RoleName.ADMIN);
    const adminRecord = await hire('The Admin', { userId: admin.id });
    expect(await answers(admin.token)).toEqual(allowed);
    const own = ['types 200', 'rename 200', 'list 200', 'person 200', 'line 403 OWN_RECORD', 'opening 403 OWN_RECORD', 'template 200'];
    expect(await answers(admin.token, adminRecord)).toEqual(own);

    await flag('hr-office', true);
    expect(await answers(admin.token)).toEqual(closed('403 PEOPLE_READ_ONLY'));
    // Not even that there was a change.
    expect(await read('/hr-history?kind=leave', admin.token)).toEqual([]);
    for (const [role, code] of [[RoleName.ACCOUNTANT, 'FORBIDDEN'], [RoleName.STAFF, 'STAFF_NOT_ALLOWED']] as const) expect(await answers((await login(role)).token)).toEqual(closed(`403 ${code}`));
    const hrRecord = await hire('Meena of HR');
    const hr = await login(RoleName.SALES, { isHr: true, ownEmployeeId: hrRecord });
    expect(await answers(hr.token)).toEqual(allowed);
    expect(await answers(hr.token, hrRecord)).toEqual(own);
    expect(await read(`/hr-leave/balances/${hrRecord}`, hr.token)).toMatchObject({ canChange: false });
    expect((await read<Json[]>('/hr-history?kind=leave', hr.token)).length).toBeGreaterThan(3);
    // Without a code of today it is closed for them too, like every page of HR.
    await prisma.session.updateMany({ where: { userId: hr.id }, data: { hrUsedAt: null, hrCodeAt: null } });
    expect(await answers(hr.token)).toEqual(closed('403 HR_LOCKED'));
    expect((await request(app.getHttpServer()).get('/api/v1/hr-leave/types')).status).toBe(401);
  });

  it('shows another company nothing, and is closed again while something it needs is off', async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedWorkflowMasterData(app);
    await openHr(prisma, other.user.id);
    for (const feature of ['hr-leave', 'hr-people', 'hr-attendance'] as const) await flag(feature, true, other.companyId);
    await send('post', '/hr-settings/LEAVE_FROM', { value: from, from: today, reason: 'Leave starts here' }, other.token).expect(201);
    const [{ id: casual }] = (await read<Json[]>('/hr-leave/types')).filter(({ kind }) => kind === 'CASUAL');
    expect(await read('/hr-leave/balances', other.token)).toEqual([]);
    expect(await answer(send('get', `/hr-leave/balances/${asha}`, undefined, other.token))).toBe('404 NOT_FOUND');
    expect(await answer(send('patch', `/hr-leave/types/${casual}`, { name: 'Ours' }, other.token))).toBe('404 TYPE_NOT_FOUND');
    const devi = await hire('Devi');
    await flag('hr-attendance', false);
    expect(await answer(send('get', '/hr-leave/balances'))).toBe('403 NOT_SWITCHED_ON');
    expect((await read<Json[]>('/hr-setup-list')).map(({ group }) => group)).not.toContain('LEAVE');
    // A switch closes the pages, and people get their days all the same.
    await app.get(LeaveCreditsProcessor, { strict: false }).process({ name: 'hr-leave-credits-hourly' });
    expect(await prisma.hrLeaveLine.count({ where: { employeeId: devi } })).toBe(3);
    await flag('hr-attendance', true);
    expect((await read(`/hr-leave/balances/${devi}`)).lines).toHaveLength(3);
  });
});
