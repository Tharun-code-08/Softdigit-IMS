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

const PASSWORD = 'Hs-Setup-Pass-2026!';
/** This year in India, where the company is. */
const YEAR = new Date(Date.now() + 5.5 * 3600_000).getUTCFullYear();
const RULES = { latitude: 13.0827, longitude: 80.2707, radius: 150, outside: 'REFUSE', noLocation: 'FLAG', attendanceFrom: null };
const TIMES = { starts: '22:00', ends: '06:00', restFrom: '01:00', restTo: '02:00', graceMinutes: 5 };

/** Shops, shifts and holidays over real HTTP, with every guard of the server. The rules: hr-setup.e2e-spec.ts. */
describe('Shops, shifts and holidays of HR over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let companyId: string;
  let shopId: string;
  let owner: string;
  let accountant: string;
  let staff: string;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  let savedRoles: string | undefined;
  jest.setTimeout(120_000);

  const data = <T = Record<string, unknown>>(res: request.Response) => unwrap<T>(res.body) as T;
  const call = (method: 'get' | 'put' | 'post' | 'patch' | 'delete', path: string, body?: object, token = owner) =>
    request(app.getHttpServer())[method](`/api/v1/${path}`).set({ Authorization: `Bearer ${token}` }).send(body);

  async function signIn(role: RoleName): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const email = `hs-${role.toLowerCase()}-${tag}@e2e.local`;
    const user = await prisma.user.create({ data: { name: role, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId, shopId } });
    if (role === RoleName.STAFF) return staffToken(user.id);
    const res = await request(app.getHttpServer()).post('/api/v1/auth/mobile/login').set({ 'X-Client': 'mobile-app', 'X-Device-Id': `device-hs-${tag}-${role}` }).send({ email, password: PASSWORD }).expect(201);
    return data<{ accessToken: string }>(res).accessToken;
  }
  /** A staff login has no password: its sign-in is made directly. */
  async function staffToken(userId: string): Promise<string> {
    return (await app.get(AuthService).issueSessionForUser(userId, { client: 'hr-app', deviceId: `device-hs-${tag}-staff`, method: 'phone' })).accessToken;
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    savedRoles = process.env.MFA_REQUIRED_ROLES;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    companyId = (await prisma.company.create({ data: { companyCode: `HS${tag}`, companyName: `Setup ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 3600_000) } })).id;
    shopId = (await prisma.shop.create({ data: { companyId, shopNumber: `HS-${tag}`, shopName: 'Main shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hs-${tag}@e2e.local` } })).id;
    owner = await signIn(RoleName.OWNER);
    accountant = await signIn(RoleName.ACCOUNTANT);
    staff = await signIn(RoleName.STAFF);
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
    expect(data(await call('get', 'hr-setup/available').expect(200))).toEqual({ available: false });
    for (const path of ['hr-shops', 'shifts', 'hr-holidays?year=2026']) expect((await call('get', path).expect(403)).body.error.code).toBe('FORBIDDEN');
    await call('put', `hr-shops/${shopId}`, RULES).expect(403);
    await app.get(FeatureFlagsService).setEnabled(companyId, 'hr-attendance', true);
    expect(data(await call('get', 'hr-setup/available').expect(200))).toEqual({ available: true });
  });

  it('saves a shop, a shift and a holiday, and keeps them in the history', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(data(await call('put', `hr-shops/${shopId}`, RULES).expect(200))).toEqual({ id: shopId, name: 'Main shop', ...RULES });
    expect(data(await call('get', 'hr-shops').expect(200))).toEqual([{ id: shopId, name: 'Main shop', ...RULES }]);

    const shift = data<{ id: string }>(await call('post', 'shifts', { name: 'Night', ...TIMES }).expect(201));
    expect(shift).toMatchObject({ name: 'Night', archived: false, versions: [{ ...TIMES, validFrom: null, state: 'CURRENT', overnight: true, workMinutes: 420, warnings: [] }] });
    const nextYear = YEAR + 1;
    const changed = data<{ versions: { id: string; state: string }[] }>(await call('post', `shifts/${shift.id}/versions`, { ...TIMES, starts: '21:00', validFrom: `${nextYear}-12-01` }).expect(201));
    expect(changed.versions.map((v) => v.state)).toEqual(['COMING', 'CURRENT']);
    expect(data(await call('delete', `shifts/${shift.id}/versions/${changed.versions[0].id}`).expect(200))).toEqual(shift);
    expect(data(await call('patch', `shifts/${shift.id}`, { archived: true }).expect(200))).toMatchObject({ archived: true });

    const holiday = data<{ id: string }>(await call('post', 'hr-holidays', { date: `${nextYear}-12-25`, name: 'Christmas', kind: 'FESTIVAL', allShops: false, shopIds: [shopId] }).expect(201));
    expect(holiday).toMatchObject({ allShops: false, shops: [{ id: shopId, name: 'Main shop' }], past: false });
    expect(data(await call('get', `hr-holidays?year=${nextYear}`).expect(200))).toEqual({ year: nextYear, allowed: { national: 4, festival: 5 }, shops: [{ id: shopId, name: 'Main shop', national: 0, festival: 1 }], holidays: [holiday] });
    expect(data(await call('post', `hr-holidays/${holiday.id}/remove`, {}).expect(200))).toEqual({ ok: true });

    const lines = data<{ action: string; by: string }[]>(await call('get', 'hr-history?kind=setup').expect(200));
    expect(lines.map((line) => line.action).reverse()).toEqual(['SHOP_RULES_CHANGED', 'SHIFT_ADDED', 'SHIFT_TIMES_CHANGED', 'SHIFT_CHANGE_TAKEN_BACK', 'SHIFT_ARCHIVED', 'HOLIDAY_ADDED', 'HOLIDAY_REMOVED']);
  });

  it('names the field that is refused, by the body check and by the rules', async () => {
    if (!E2E_DB_ENABLED) return;
    const refusal = async (sent: request.Test, status: number) => (await sent.expect(status)).body.error;
    expect(await refusal(call('put', `hr-shops/${shopId}`, { ...RULES, radius: 20 }), 400)).toMatchObject({ code: 'BAD_REQUEST', message: 'The radius must be a whole number from 50 to 1000 metres.', details: { field: 'radius' } });
    expect(await refusal(call('put', `hr-shops/${shopId}`, { ...RULES, longitude: null }), 400)).toMatchObject({ details: { field: 'longitude' } });
    await call('post', 'shifts', { name: 'Day', ...TIMES }).expect(201);
    expect(await refusal(call('post', 'shifts', { name: ' day ', ...TIMES }), 409)).toMatchObject({ code: 'CONFLICT', details: { field: 'name' } });
    expect(await refusal(call('post', 'hr-holidays', { date: `${YEAR - 1}-12-25`, name: 'Christmas', kind: 'FESTIVAL', allShops: true, shopIds: [] }), 400)).toMatchObject({ details: { field: 'reason' } });
    await call('put', `hr-shops/${randomUUID()}`, RULES).expect(404);
  });

  it('is read with the right to read, changed with the right to change, and closed to staff logins', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const path of ['hr-setup/available', 'hr-shops', 'shifts', `hr-holidays?year=${YEAR}`]) {
      await call('get', path, undefined, accountant).expect(200);
      await call('get', path, undefined, staff).expect(403);
      await request(app.getHttpServer()).get(`/api/v1/${path}`).expect(401);
    }
    await call('put', `hr-shops/${shopId}`, RULES, accountant).expect(403);
    await call('post', 'shifts', { name: 'Mine', ...TIMES }, accountant).expect(403);
  });
});
