import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import request = require('supertest');
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { saveSecret } from '../src/modules/employees/employee-secrets';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Line = { key: string; group: string; state: string; count: number; text: string; to: string };

/** The setup list over HTTP, against what the other pages have entered. Its sentences: setup-list.spec.ts. */
describe('Setup list of HR (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: WorkflowContext;
  let nextMobile = 9_100_000_000;
  const env = { MFA_REQUIRED_ROLES: '', SECRET_VAULT_KEYS: `hr1:${Buffer.alloc(32, 1).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: 'hr1' };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    Object.assign(process.env, env);
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (app) await app.close();
  });

  type Feature = 'hr-people' | 'hr-office' | 'hr-attendance' | 'hr-notice' | 'hr-app-logins';
  const flag = (name: Feature, on: boolean) => app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, name, on);
  const send = (method: 'get' | 'post' | 'put', path: string, body?: Json, token = owner.token) => request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);
  const list = async (token = owner.token) => {
    const lines = unwrap<Line[]>((await send('get', '/hr-setup-list', undefined, token).expect(200)).body)!;
    return Object.fromEntries(lines.map((line) => [line.key, line]));
  };
  const code = async (sent: request.Test) => { const { status, body } = await sent; return [status, body.error?.code].join(' '); };
  const companyId = () => owner.companyId;
  /** Somebody about whom nothing is missing but the manager. */
  const hire = (name: string, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) => prisma.employee.create({
    data: {
      companyId: companyId(), employeeCode: `S-${randomUUID().slice(0, 8)}`, name, phone: String(nextMobile++), joiningDate: new Date('2024-03-04'), dateOfBirth: new Date('1996-08-14'), gender: 'Female',
      designation: 'Packer', fatherOrHusbandName: 'Ravi', shopId: owner.shopId, jobLines: { create: { companyId: companyId(), validFrom: null, designation: 'Packer', legalGroup: 'WORKER', employmentType: 'FULL_TIME', applied: true } }, ...more,
    },
  });
  async function login(role: RoleName, marks: Json = {}) {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `setup-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: companyId() } }, data: marks });
    const { accessToken } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return { id, token: accessToken as string };
  }

  it('is closed until the company has it, and starts with everybody missing', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await code(send('get', '/hr-setup-list'))).toBe('403 NOT_SWITCHED_ON');
    await flag('hr-people', true);
    const { headers, body } = await send('get', '/hr-setup-list').expect(200);
    expect(headers['cache-control']).toBe('no-store');
    expect(unwrap<Line[]>(body)!.map(({ group }) => group)).not.toContain('ATTENDANCE');
    const lines = await list();
    expect(lines.employees).toEqual({ key: 'employees', group: 'PEOPLE', state: 'MISSING', count: 0, text: 'Nobody works here yet.', to: '/hr/employees' });
    for (const key of ['privacyNotice', 'managersInApp', 'shifts']) expect(lines).not.toHaveProperty(key);
    expect(lines.contactPerson.state).toBe('MISSING');
  });

  it('follows what HR enters, line by line', async () => {
    if (!E2E_DB_ENABLED) return;
    const meera = await hire('Meera');
    const asha = await hire('Asha', { reportsToId: meera.id });
    expect(await list()).toMatchObject({
      employees: { state: 'DONE', count: 2 }, joiningDay: { state: 'DONE' }, registerFacts: { state: 'DONE' }, mobileNumbers: { state: 'DONE' }, fullAadhaar: { state: 'DONE' }, leaverLogins: { state: 'DONE' },
      managers: { state: 'LOOK', text: 'Meera has no manager. HR decides about their requests.', to: `/hr/employees/${meera.id}?tab=job` },
    });

    await prisma.employee.update({ where: { id: asha.id }, data: { joiningDate: null, phone: meera.phone } });
    await prisma.hrJobLine.updateMany({ where: { employeeId: asha.id }, data: { legalGroup: null } });
    await prisma.$transaction((tx) => saveSecret(tx, { companyId: companyId(), employeeId: asha.id }, 'ID_PROOF', '2345 6789 0123'));
    expect(await list()).toMatchObject({
      joiningDay: { state: 'MISSING', text: 'Asha has no joining day.' }, registerFacts: { state: 'LOOK', text: 'Asha has no legal group.' },
      mobileNumbers: { state: 'MISSING', text: 'Asha and Meera have a number that somebody else has too.' }, fullAadhaar: { state: 'LOOK', text: 'A full Aadhaar number is still saved for Asha.' },
    });
    // The number itself is nowhere in the answer. The ids in the links go first: one can end in twelve digits.
    expect(JSON.stringify(await list()).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '')).not.toMatch(/0123|\d{12}/);
    await prisma.employeeSecret.deleteMany({ where: { employeeId: asha.id } });
    await prisma.employee.update({ where: { id: asha.id }, data: { joiningDate: new Date('2024-03-04'), phone: String(nextMobile++) } });
    expect(await list()).toMatchObject({ joiningDay: { state: 'DONE' }, mobileNumbers: { state: 'DONE' }, fullAadhaar: { state: 'DONE' } });
  });

  it('knows who stands for HR, and when they no longer can', async () => {
    if (!E2E_DB_ENABLED) return;
    await prisma.hrCompanyRule.create({ data: { companyId: companyId(), key: 'HR_CONTACT', value: owner.user.id, validFrom: new Date('2026-01-01'), reason: 'First contact person', setById: owner.user.id } });
    expect((await list()).contactPerson).toMatchObject({ state: 'DONE' });
    await prisma.hrCompanyRule.updateMany({ where: { companyId: companyId() }, data: { value: randomUUID() } });
    expect((await list()).contactPerson).toMatchObject({ state: 'MISSING', text: expect.stringContaining('no longer works for HR') });
  });

  it('shows a paid login of somebody who left, but not the one for the app, and not while they work here again', async () => {
    if (!E2E_DB_ENABLED) return;
    const [paid, staff] = [await login(RoleName.SALES), await login(RoleName.STAFF)];
    const left = { status: 'EXITED', isActive: false, exitDate: new Date('2026-01-31') } as const;
    const ravi = await hire('Ravi', { ...left, userId: paid.id });
    await hire('Sita', { ...left, userId: staff.id });
    expect((await list()).leaverLogins).toMatchObject({ state: 'LOOK', count: 1, text: 'Ravi has left, and their paid login is still open. The Owner or an Admin closes it on the Users page.', to: `/hr/employees/${ravi.id}` });
    await prisma.companyMembership.updateMany({ where: { userId: paid.id }, data: { status: 'SUSPENDED' } });
    expect((await list()).leaverLogins.state).toBe('DONE');

    // The only Owner keeps their login, also after their own record has ended. With a second Owner it can be closed.
    const record = await hire('Uma', { ...left, userId: owner.user.id });
    expect((await list()).leaverLogins.state).toBe('DONE');
    const second = await login(RoleName.OWNER);
    expect((await list()).leaverLogins).toMatchObject({ state: 'LOOK', count: 1, to: `/hr/employees/${record.id}` });
    await prisma.user.update({ where: { id: second.id }, data: { isActive: false } });
    expect((await list()).leaverLogins.state).toBe('DONE');
  });

  it('shows the login of somebody who worked for HR alone and got a paid role, until their account is off', async () => {
    if (!E2E_DB_ENABLED) return;
    const divya = await hire('Divya');
    const forHr = await login(RoleName.ADMIN, { isHr: true, ownEmployeeId: divya.id });
    expect((await list()).leaverLogins.state).toBe('DONE');
    await prisma.employee.update({ where: { id: divya.id }, data: { status: 'EXITED', isActive: false, exitDate: new Date('2026-01-31') } });
    expect((await list()).leaverLogins).toMatchObject({ state: 'LOOK', count: 1, to: `/hr/employees/${divya.id}` });
    await prisma.user.update({ where: { id: forHr.id }, data: { isActive: false } });
    expect((await list()).leaverLogins.state).toBe('DONE');
  });

  it('finds a number twice as the invitation does: also with somebody whose last day has passed', async () => {
    if (!E2E_DB_ENABLED) return;
    const asha = await prisma.employee.findFirstOrThrow({ where: { companyId: companyId(), name: 'Asha' } });
    const past = await hire('Vani', { phone: asha.phone, exitDate: new Date('2026-01-31') });
    expect((await list()).mobileNumbers).toMatchObject({ state: 'MISSING', count: 1, text: 'Asha has a number that somebody else has too.' });
    await prisma.employee.update({ where: { id: past.id }, data: { status: 'EXITED' } });
    expect((await list()).mobileNumbers).toMatchObject({ state: 'DONE' });
  });

  it('has the attendance lines with attendance, from the same places as its pages', async () => {
    if (!E2E_DB_ENABLED) return;
    await flag('hr-attendance', true);
    expect(await list()).toMatchObject({ shopLocations: { group: 'ATTENDANCE', state: 'MISSING', count: 1 }, shifts: { state: 'MISSING' }, usualShift: { state: 'MISSING', text: 'Asha and Meera have none.' }, holidays: { state: 'MISSING' }, firstDay: { state: 'MISSING', text: 'No shop has one yet.' } });
    await prisma.hrShopRules.create({ data: { shopId: owner.shopId!, companyId: companyId(), latitude: 13.04, longitude: 80.23, attendanceFrom: new Date('2027-01-01') } });
    const shift = await prisma.shift.create({ data: { companyId: companyId(), name: 'Day', versions: { create: { companyId: companyId(), validFrom: null, starts: 540, ends: 1080 } } } });
    for (const { id } of await prisma.employee.findMany({ where: { companyId: companyId() } })) await prisma.hrUsualShift.create({ data: { companyId: companyId(), employeeId: id, validFrom: new Date('2027-01-01'), shiftId: shift.id, weeklyOffs: [0] } });
    const year = new Date().getUTCFullYear();
    const holidays = (of: number) => Array.from({ length: 9 }, (_, at) => ({ companyId: companyId(), date: new Date(Date.UTC(of, at, 15)), name: `Holiday ${at}`, kind: at < 4 ? 'NATIONAL' as const : 'FESTIVAL' as const, allShops: true }));
    await prisma.hrHoliday.createMany({ data: [...holidays(year), ...holidays(year + 1)] });
    const lines = await list();
    expect(Object.values(lines).filter(({ group }) => group === 'ATTENDANCE').map(({ key, state }) => `${key} ${state}`)).toEqual(['shopLocations DONE', 'shifts DONE', 'usualShift DONE', 'holidays DONE', 'firstDay DONE']);
  });

  it('has the lines of the notice and the phone app where they are switched on', async () => {
    if (!E2E_DB_ENABLED) return;
    await flag('hr-notice', true);
    await flag('hr-app-logins', true);
    expect(await list()).toMatchObject({ privacyNotice: { state: 'MISSING', text: 'No version is in force.' }, managersInApp: { state: 'LOOK', text: 'Meera has not joined yet.' } });
    const now = new Date();
    await prisma.hrNotice.create({ data: { companyId: companyId(), version: 1, bankVersion: 1, text: 'What we keep', textTamil: 'உரை', bankText: 'Your account', bankTextTamil: 'கணக்கு', contactName: 'HR', contactReach: 'hr@e2e.local', validFrom: new Date('2026-01-01'), publishedAt: now, edit: 1, editedAt: now } });
    expect((await list()).privacyNotice).toMatchObject({ state: 'LOOK', text: 'Asha and Meera have not read it yet.' });
    const notice = await prisma.hrNotice.findFirstOrThrow({ where: { companyId: companyId() } });
    const people = await prisma.employee.findMany({ where: { companyId: companyId(), name: { in: ['Asha', 'Meera'] } } });
    await prisma.hrNoticeAnswer.createMany({ data: people.map(({ id }) => ({ companyId: companyId(), employeeId: id, noticeId: notice.id, reply: 'READ' as const, way: 'PAPER' as const, day: new Date('2026-12-01'), answeredAt: now })) });
    expect((await list()).privacyNotice).toMatchObject({ state: 'DONE' });
    expect((await list()).privacyNotice.text).toBe('Everybody has answered it.');
    await prisma.employee.updateMany({ where: { name: 'Asha', companyId: companyId() }, data: { upiId: 'asha@bank' } });
    expect((await list()).privacyNotice).toMatchObject({ state: 'LOOK', count: 1, to: '/hr/settings/privacy-notice?view=Who+has+read+it', text: 'Asha has a bank account here without having said yes to it.' });
  });

  it('leaves the Aadhaar line out for somebody without the right to such numbers', async () => {
    if (!E2E_DB_ENABLED) return;
    // Without the HR office an Admin does the work of HR.
    const admin = await login(RoleName.ADMIN);
    const lines = await list(admin.token);
    expect(lines).toHaveProperty('employees');
    expect(lines).not.toHaveProperty('fullAadhaar');
    expect(await list()).toHaveProperty('fullAadhaar');
  });

  it('is for the Owner and HR, names nobody whose pay is hidden with their numbers, and stays in the company', async () => {
    if (!E2E_DB_ENABLED) return;
    await flag('hr-office', true);
    const hr = await login(RoleName.SALES, { isHr: true });
    const hidden = await hire('Hidden Person', { payHiddenAt: new Date(), upiId: 'hidden@bank' });
    await prisma.$transaction((tx) => saveSecret(tx, { companyId: companyId(), employeeId: hidden.id }, 'ID_PROOF', '234567890123'));
    expect((await list()).fullAadhaar).toMatchObject({ state: 'LOOK', text: 'A full Aadhaar number is still saved for Hidden Person.' });
    const seen = await list(hr.token);
    expect(seen.fullAadhaar).toMatchObject({ state: 'DONE', text: 'None is saved for the people whose numbers you may see.' });
    expect(seen.privacyNotice.text).not.toMatch(/Hidden Person has a bank account|and Hidden Person have a bank account/);
    for (const role of [RoleName.ADMIN, RoleName.ACCOUNTANT, RoleName.STAFF]) expect({ role, code: (await code(send('get', '/hr-setup-list', undefined, (await login(role)).token))).slice(0, 3) }).toEqual({ role, code: '403' });
    const other = await seedWorkflowMasterData(app);
    await openHr(prisma, other.user.id);
    await app.get(FeatureFlagsService, { strict: false }).setEnabled(other.companyId, 'hr-people', true);
    expect((await list(other.token)).employees.state).toBe('MISSING');
  });
});
