import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { JobUpkeepService } from '../src/modules/hr-job/job-upkeep.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';

const PASSWORD = 'Hr-Job-Pass-2026!';
const DAY_MS = 24 * 3600_000;
/** Days from today in India, where the company is. */
const day = (n: number) => new Date(Date.now() + 5.5 * 3600_000 + n * DAY_MS).toISOString().slice(0, 10);

const PERIOD = { from: day(-30), to: day(0) };
const REPORT = `payroll/reports/joiners-and-leavers?from=${PERIOD.from}&to=${PERIOD.to}`;

/** The job history over real HTTP, with every guard of the server, and what the phone of a leaver may still do. The rules: hr-job.e2e-spec.ts. */
describe('Job history of employees over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let companyId: string;
  let shopId: string;
  let owner: string;
  let accountant: string;
  let staffId: string;
  let staff: { accessToken: string; refreshCookieValue: string };
  let employeeId: string;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const HR_APP = { 'X-Client': 'hr-app', 'X-Device-Id': `device-hj-${tag}-staff`, 'X-App-Version': '1.0.0' };
  let savedRoles: string | undefined;
  jest.setTimeout(120_000);

  const data = <T = Record<string, unknown>>(res: request.Response) => unwrap<T>(res.body) as T;
  const call = (method: 'get' | 'post' | 'patch', path: string, body?: object, token = owner) =>
    request(app.getHttpServer())[method](`/api/v1/${path}`).set({ Authorization: `Bearer ${token}` }).send(body);
  const inApp = (method: 'get' | 'post', path: string, body?: object) => call(method, path, body, staff.accessToken).set(HR_APP);
  const punch = () => ({ key: randomUUID(), kind: 'OUT', secondsAgo: 2, timeSure: true, phoneTime: `${day(0)}T09:00:00.000+05:30`, location: null, noLocation: 'DENIED', photo: false });
  const renew = () => request(app.getHttpServer()).post('/api/v1/auth/mobile/refresh').set(HR_APP).send({ refreshToken: staff.refreshCookieValue });
  /** Status and code of a refusal. */
  const refusal = async (sent: request.Test) => {
    const { status, body } = await sent;
    return [status, body.error?.code, body.error?.details?.field].filter(Boolean).join(' ');
  };

  async function account(role: RoleName): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    return (await prisma.user.create({ data: { name: role, email: `hj-${role.toLowerCase()}-${tag}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId, shopId } })).id;
  }
  async function signIn(role: RoleName): Promise<string> {
    await account(role);
    const res = await request(app.getHttpServer()).post('/api/v1/auth/mobile/login').set({ 'X-Client': 'mobile-app', 'X-Device-Id': `device-hj-${tag}-${role}` }).send({ email: `hj-${role.toLowerCase()}-${tag}@e2e.local`, password: PASSWORD }).expect(201);
    return data<{ accessToken: string }>(res).accessToken;
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    savedRoles = process.env.MFA_REQUIRED_ROLES;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    companyId = (await prisma.company.create({ data: { companyCode: `HJ${tag}`, companyName: `Jobs ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * DAY_MS) } })).id;
    shopId = (await prisma.shop.create({ data: { companyId, shopNumber: `HJ-${tag}`, shopName: 'Main shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hj-${tag}@e2e.local` } })).id;
    owner = await signIn(RoleName.OWNER);
    accountant = await signIn(RoleName.ACCOUNTANT);
    staffId = await account(RoleName.STAFF);
    // A staff login has no password: its sign-in is made directly.
    staff = await app.get(AuthService).issueSessionForUser(staffId, { client: 'hr-app', deviceId: HR_APP['X-Device-Id'], method: 'phone' });
    employeeId = data<{ id: string }>(await call('post', 'employees', { name: 'Asha', employeeCode: 'E-1', shopId, userId: staffId }).expect(201)).id;
  });

  afterAll(async () => {
    if (savedRoles === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = savedRoles;
    if (!app) return;
    const ids = (await prisma.companyMembership.findMany({ where: { companyId }, select: { userId: true } })).map((m) => m.userId);
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.companyMembership.deleteMany({ where: { companyId } });
    await deleteTestCompanies(prisma, [companyId]);
    await app.close();
  });

  it('is closed until it is switched on for the company, and then knows what was changed before', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const sent of [call('get', `employees/${employeeId}/job`), call('post', `employees/${employeeId}/job`, {}), call('post', `employees/${employeeId}/last-day`, { day: day(0), kind: 'RESIGNED' })]) expect(await refusal(sent)).toBe('403 NOT_SWITCHED_ON');
    for (const sent of [call('get', REPORT), call('post', 'payroll/reports/joiners-and-leavers/file', { ...PERIOD, format: 'csv' })]) expect(await refusal(sent)).toBe('403 NOT_SWITCHED_ON');
    await call('patch', `employees/${employeeId}`, { designation: 'Cashier' }).expect(200);
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-people', true);
    const job = data(await call('get', `employees/${employeeId}/job`).expect(200));
    expect(job).toMatchObject({ version: 2, canChange: true, lastDay: null, lines: [{ from: day(0), state: 'CURRENT', changed: ['designation'], designation: 'Cashier', shop: { id: shopId, name: 'Main shop' }, by: 'OWNER' }, { from: null, state: 'PAST', designation: null }] });
  });

  it('is changed and taken back, and stands in the history', async () => {
    if (!E2E_DB_ENABLED) return;
    const changed = data(await call('post', `employees/${employeeId}/job`, { from: day(30), reason: 'Runs the evening counter', designation: 'Senior cashier', version: 2 }).expect(200));
    expect(changed).toMatchObject({ version: 3, lines: [{ from: day(30), state: 'COMING', designation: 'Senior cashier', reason: 'Runs the evening counter', by: 'OWNER' }, {}, {}] });
    expect((await call('post', `employees/${employeeId}/job/take-back`, { from: day(30), version: 2 }).expect(409)).body.error).toMatchObject({ code: 'CHANGED_MEANWHILE', details: { by: 'OWNER', at: expect.any(String) } });
    expect(data(await call('post', `employees/${employeeId}/job/take-back`, { from: day(30), version: 3 }).expect(200))).toMatchObject({ version: 4, lines: [{ from: day(0) }, { from: null }] });
    expect(await refusal(call('post', `employees/${employeeId}/job`, { from: day(-90), reason: 'Late', designation: 'x' }))).toBe('400 DAY_TOO_EARLY from');
    expect(await refusal(call('post', `employees/${employeeId}/job`, { from: '2027-02-30', reason: 'x' }))).toBe('400 BAD_REQUEST from');
    expect(await refusal(call('get', `employees/${randomUUID()}/job`))).toBe('404 NOT_FOUND');
    const lines = data<{ action: string }[]>(await call('get', `hr-history?kind=employee&employeeId=${employeeId}`).expect(200));
    expect(lines.map(({ action }) => action).slice(0, 2)).toEqual(['JOB_CHANGE_TAKEN_BACK', 'JOB_CHANGED']);
  });

  it('is only for those who may change staff records', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const token of [accountant, staff.accessToken]) {
      await call('get', `employees/${employeeId}/job`, undefined, token).expect(403);
      await call('post', `employees/${employeeId}/job`, { from: day(1), reason: 'x', designation: 'x' }, token).expect(403);
    }
    await request(app.getHttpServer()).get(`/api/v1/employees/${employeeId}/job`).expect(401);
  });

  it('who joined and left is a report and a file, for those who may change staff records', async () => {
    if (!E2E_DB_ENABLED) return;
    await call('post', 'employees', { name: 'Bala', employeeCode: 'E-2', shopId, joiningDate: day(-3) }).expect(201);
    expect(data(await call('get', REPORT).expect(200))).toEqual([expect.objectContaining({ name: 'Bala', step: 'JOINED', day: day(-3), shop: { id: shopId, name: 'Main shop' }, leaving: null })]);
    const { headers, text } = await call('post', 'payroll/reports/joiners-and-leavers/file', { ...PERIOD, format: 'csv' }).expect(200);
    expect(headers['content-disposition']).toBe(`attachment; filename="joiners-and-leavers-${PERIOD.from}-to-${PERIOD.to}.csv"`);
    expect(text).toContain('"E-2","Bala","Joined"');
    for (const token of [accountant, staff.accessToken]) {
      await call('get', REPORT, undefined, token).expect(403);
      await call('post', 'payroll/reports/joiners-and-leavers/file', { ...PERIOD, format: 'csv' }, token).expect(403);
    }
  });

  it('the file of who joined and left needs a fresh code, the page does not', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id: ownerId } = await prisma.user.findFirstOrThrow({ where: { email: `hj-owner-${tag}@e2e.local` } });
    // On the website: a phone app has no HR pages.
    const { accessToken } = await app.get(AuthService).issueSessionForUser(ownerId);
    const file = () => call('post', 'payroll/reports/joiners-and-leavers/file', { ...PERIOD, format: 'csv' }, accessToken);
    const exported = async () => data<{ action: string }[]>(await call('get', 'hr-history?kind=employee', undefined, accessToken).expect(200)).filter(({ action }) => action === 'STAFF_EXPORTED').length;
    const flags = app.get(FeatureFlagsService);
    await flags.setEnabled(companyId, 'hr-office', true);
    try {
      await openHr(prisma, ownerId);
      const before = await exported();
      await prisma.session.updateMany({ where: { userId: ownerId }, data: { hrCodeAt: new Date(Date.now() - 6 * 60_000) } });
      expect(await refusal(file())).toBe('403 HR_CODE_REQUIRED');
      await call('get', REPORT, undefined, accessToken).expect(200);
      expect(await exported()).toBe(before);
      await openHr(prisma, ownerId);
      await file().expect(200);
      expect(await exported()).toBe(before + 1);
    } finally {
      await flags.setEnabled(companyId, 'hr-office', false);
    }
  });

  it('after the last day the phone only sends and leaves, and later nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(data(await inApp('get', 'hr-app/start').expect(200))).toMatchObject({ access: { state: 'OPEN', sendUntil: null } });
    const [before, shown] = [await refusal(inApp('post', 'hr/me/punches', punch())), await refusal(inApp('get', 'hr/me/attendance'))];
    await inApp('get', 'auth/me').expect(200);

    // Entered a day late.
    const { lastDay } = data<{ lastDay: object }>(await call('post', `employees/${employeeId}/last-day`, { day: day(-1), kind: 'RESIGNED' }).expect(200));
    expect(lastDay).toMatchObject({ day: day(-1), by: 'OWNER', loginSendsUntil: day(2), loginClosedAt: null });
    expect(data(await call('get', `employees/${employeeId}`).expect(200))).toMatchObject({ status: 'EXITED' });
    expect(data(await inApp('get', 'hr-app/start').expect(200))).toMatchObject({ access: { state: 'ENDED', sendUntil: new Date(Date.parse(`${day(3)}T00:00:00+05:30`)).toISOString() } });
    for (const path of ['auth/me', `hr/me/days?from=${day(-3)}&to=${day(-1)}`, 'hr/me/notice']) expect(await refusal(inApp('get', path))).toBe('403 ACCESS_ENDED');
    // Whatever the check-in and the day of the check-out are answered, they are not refused at the door.
    expect(await refusal(inApp('post', 'hr/me/punches', punch()))).toBe(before);
    expect(await refusal(inApp('get', 'hr/me/attendance'))).toBe(shown);
    await inApp('get', 'auth/mobile/staff-invitations').expect(200);
    const renewed = data<{ accessToken: string; refreshToken: string }>(await renew().expect(201));
    staff = { accessToken: renewed.accessToken, refreshCookieValue: renewed.refreshToken };

    // The hourly job, three days from now.
    await app.get(JobUpkeepService).run(new Date(Date.parse(`${day(3)}T00:35:00+05:30`)));
    expect(await refusal(renew())).toBe('401 ACCESS_ENDED');
    await inApp('get', 'hr-app/start').expect(401);
    expect(data(await call('get', `employees/${employeeId}/job`).expect(200))).toMatchObject({ lastDay: { loginSendsUntil: null, loginClosedAt: expect.any(String) } });

    // They stay after all: they sign in again, and everything is open.
    await call('post', `employees/${employeeId}/last-day/take-back`, { reason: 'Stays after all' }).expect(200);
    staff = await app.get(AuthService).issueSessionForUser(staffId, { client: 'hr-app', deviceId: HR_APP['X-Device-Id'], method: 'phone' });
    expect(data(await inApp('get', 'hr-app/start').expect(200))).toMatchObject({ access: { state: 'OPEN', sendUntil: null } });
    await inApp('get', 'auth/me').expect(200);
  });
});
