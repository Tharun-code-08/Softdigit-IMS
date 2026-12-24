import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';

const PASSWORD = 'Hr-Roster-Pass-2026!';
/** Days from today in India, where the company is. */
const day = (n: number) => new Date(Date.now() + 5.5 * 3600_000 + n * 24 * 3600_000).toISOString().slice(0, 10);

/** The roster over real HTTP, with every guard of the server. The rules: hr-roster.e2e-spec.ts. */
describe('Roster of HR over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let companyId: string;
  let shopId: string;
  let employeeId: string;
  let owner: string;
  let accountant: string;
  let staff: string;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  let savedRoles: string | undefined;
  jest.setTimeout(120_000);

  const data = <T = Record<string, unknown>>(res: request.Response) => unwrap<T>(res.body) as T;
  const call = (method: 'get' | 'post' | 'delete' | 'patch', path: string, body?: object, token = owner) =>
    request(app.getHttpServer())[method](`/api/v1/${path}`).set({ Authorization: `Bearer ${token}` }).send(body);
  const week = `roster?from=${day(0)}&to=${day(6)}`;

  async function signIn(role: RoleName): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const email = `hrr-${role.toLowerCase()}-${tag}@e2e.local`;
    const user = await prisma.user.create({ data: { name: role, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId, shopId } });
    // A staff login has no password: its sign-in is made directly.
    if (role === RoleName.STAFF) return (await app.get(AuthService).issueSessionForUser(user.id, { client: 'hr-app', deviceId: `device-hrr-${tag}-staff`, method: 'phone' })).accessToken;
    const res = await request(app.getHttpServer()).post('/api/v1/auth/mobile/login').set({ 'X-Client': 'mobile-app', 'X-Device-Id': `device-hrr-${tag}-${role}` }).send({ email, password: PASSWORD }).expect(201);
    return data<{ accessToken: string }>(res).accessToken;
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    savedRoles = process.env.MFA_REQUIRED_ROLES;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    companyId = (await prisma.company.create({ data: { companyCode: `RO${tag}`, companyName: `Roster ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 3600_000) } })).id;
    shopId = (await prisma.shop.create({ data: { companyId, shopNumber: `RO-${tag}`, shopName: 'Main shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ro-${tag}@e2e.local` } })).id;
    owner = await signIn(RoleName.OWNER);
    accountant = await signIn(RoleName.ACCOUNTANT);
    staff = await signIn(RoleName.STAFF);
    employeeId = data<{ id: string }>(await call('post', 'employees', { name: 'Asha', employeeCode: 'E-1', shopId }).expect(201)).id;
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

  it('is closed until attendance is switched on for the company', async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await call('get', week).expect(403)).body.error.code).toBe('FORBIDDEN');
    await call('post', 'roster/usual', {}).expect(403);
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-attendance', true);
    await call('get', week).expect(200);
  });

  it('gives a usual shift and a day off, reads the week, and takes a coming shift back', async () => {
    if (!E2E_DB_ENABLED) return;
    const shift = data<{ id: string }>(await call('post', 'shifts', { name: 'Morning', starts: '09:00', ends: '18:00', restFrom: null, restTo: null, graceMinutes: 0 }).expect(201));
    const usual = { employeeIds: [employeeId], shiftId: shift.id, weeklyOffs: [] };
    expect(data(await call('post', 'roster/usual', { ...usual, from: day(0) }).expect(201))).toEqual({ people: 1, left: [] });
    await call('post', 'roster/usual', { ...usual, from: day(20) }).expect(201);
    expect(data(await call('post', 'roster/days', { employeeIds: [employeeId], from: day(1), to: day(1), change: 'OFF' }).expect(201))).toEqual({ people: 1, left: [] });

    const { body } = await call('get', `${week}&shopId=${shopId}&search=ash&take=5`).expect(200);
    expect(body).toMatchObject({ success: true, meta: { nextCursor: null, limit: 5, hasMore: false } });
    const times = { id: shift.id, name: 'Morning', starts: '09:00', ends: '18:00' };
    const plain = (n: number) => ({ date: day(n), kind: 'SHIFT', shift: times, holiday: null, changed: false });
    expect(body.data).toEqual([{
      employeeId, name: 'Asha', employeeCode: 'E-1', designation: null, shop: { id: shopId, name: 'Main shop' },
      usual: { id: expect.any(String), from: day(0), shift: times, weeklyOffs: [] },
      coming: [{ id: expect.any(String), from: day(20), shift: times, weeklyOffs: [] }],
      days: [plain(0), { date: day(1), kind: 'OFF', shift: null, holiday: null, changed: true }, ...[2, 3, 4, 5, 6].map(plain)],
    }]);
    expect((await call('patch', `shifts/${shift.id}`, { archived: true }).expect(409)).body.error).toMatchObject({ message: '1 person has this shift today or later. Give them another shift first.', details: { field: 'archived' } });
    expect(data(await call('delete', `roster/usual/${body.data[0].coming[0].id}`).expect(200))).toEqual({ ok: true });
    await call('delete', `roster/usual/${body.data[0].usual.id}`).expect(409);
    const lines = data<{ action: string }[]>(await call('get', `hr-history?kind=setup&employeeId=${employeeId}`).expect(200));
    expect(lines.map((line) => line.action)).toEqual(['USUAL_SHIFT_TAKEN_BACK', 'ROSTER_DAYS_CHANGED', 'USUAL_SHIFT_SET', 'USUAL_SHIFT_SET']);
  });

  it('names the field that is refused, by the check of the input and by the rules', async () => {
    if (!E2E_DB_ENABLED) return;
    const refusal = async (sent: request.Test) => (await sent.expect(400)).body.error;
    const days = { employeeIds: [employeeId], from: day(-1), to: day(0), change: 'OFF' };
    expect(await refusal(call('post', 'roster/days', days))).toMatchObject({ code: 'BAD_REQUEST', message: 'Say why: a day in the past changes.', details: { field: 'reason' } });
    expect(await refusal(call('post', 'roster/days', { ...days, change: 'HOLIDAY' }))).toMatchObject({ details: { field: 'change' } });
    expect(await refusal(call('get', `roster?from=${day(0)}&to=${day(31)}`))).toMatchObject({ message: 'Choose at most 31 days.', details: { field: 'to' } });
    expect(await refusal(call('get', `${week}&shopId=all`))).toMatchObject({ details: { field: 'shopId' } });
  });

  it('is read with the right to read, changed with the right to change, and closed to staff logins', async () => {
    if (!E2E_DB_ENABLED) return;
    await call('get', week, undefined, accountant).expect(200);
    await call('post', 'roster/days', { employeeIds: [employeeId], from: day(2), to: day(2), change: 'OFF' }, accountant).expect(403);
    await call('delete', `roster/usual/${randomUUID()}`, undefined, accountant).expect(403);
    await call('get', week, undefined, staff).expect(403);
    await request(app.getHttpServer()).get(`/api/v1/${week}`).expect(401);
  });

  // The last one: from here on HR asks the Owner for a code.
  it('is read by an Admin as before, but not changed, once the company has an HR role', async () => {
    if (!E2E_DB_ENABLED) return;
    const admin = await signIn(RoleName.ADMIN);
    const changes = () => [
      call('post', 'roster/days', { employeeIds: [employeeId], from: day(3), to: day(3), change: 'OFF' }, admin),
      call('post', 'shifts', { name: `Late ${randomUUID().slice(0, 4)}`, starts: '12:00', ends: '20:00', restFrom: null, restTo: null, graceMinutes: 0 }, admin),
    ];
    for (const sent of changes()) await sent.expect(201);
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-office', true);
    for (const sent of changes()) expect((await sent.expect(403)).body.error).toMatchObject({ code: 'PEOPLE_READ_ONLY', message: 'Only the Owner and HR can change this.' });
    await call('get', week, undefined, admin).expect(200);
  });
});
