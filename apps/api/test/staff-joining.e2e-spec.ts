import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';

type SignedIn = { accessToken: string; refreshToken: string; user: { email: string | null; role: string; companyId: string } };
const PASSWORD = 'Sj-Owner-Pass-2026!';

/** Joining the HR app over real HTTP (local test provider, code 000000). The rules: staff-joining-rules.e2e-spec.ts. */
describe('Joining the HR app over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let companyId: string;
  let owner: string;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const number = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const saved: Record<string, string | undefined> = {};
  let seq = 0;
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const phoneApp = (client = 'hr-app') => ({ 'X-Client': client, 'X-Device-Id': `device-sj-${tag}-${++seq}` });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const employee = async (phone: string) => (await prisma.employee.create({ data: { companyId, employeeCode: `SJ${++seq}`, name: `Person ${tag} ${seq}`, phone } })).id;
  const invite = (ids: string[]) => http().post('/api/v1/staff-logins/invite').set(bearer(owner)).send({ employeeIds: ids });

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const key of ['OTP_PROVIDER', 'OTP_DUMMY_CODE', 'MFA_REQUIRED_ROLES', 'WORKFLOW_FLAG_HR_APP_LOGINS']) saved[key] = process.env[key];
    Object.assign(process.env, { OTP_PROVIDER: 'dummy', OTP_DUMMY_CODE: '000000', MFA_REQUIRED_ROLES: '', WORKFLOW_FLAG_HR_APP_LOGINS: 'true' });
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    companyId = (await prisma.company.create({ data: { companyCode: `SJ${tag}`, companyName: `Joining ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 3600_000) } })).id;
    const shop = await prisma.shop.create({ data: { companyId, shopNumber: `SJ-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `sj-${tag}@e2e.local` } });
    const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const email = `sj-owner-${tag}@e2e.local`;
    await prisma.user.create({ data: { name: 'Owner', email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId: shop.id } });
    owner = data<SignedIn>(await http().post('/api/v1/auth/mobile/login').set(phoneApp('mobile-app')).send({ email, password: PASSWORD }).expect(201)).accessToken;
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    const ids = (await prisma.companyMembership.findMany({ where: { companyId }, select: { userId: true } })).map((m) => m.userId);
    await prisma.phoneVerification.deleteMany({ where: { deviceId: { startsWith: `device-sj-${tag}` } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.companyMembership.deleteMany({ where: { companyId } });
    await deleteTestCompanies(prisma, [companyId]);
    await app.close();
  });

  it('invited by number, signed in by SMS code, and kept to the HR app', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = number();
    const id = await employee(phone);
    expect(data<{ results: unknown[] }>(await invite([id]).expect(200)).results).toEqual([{ employeeId: id, result: 'INVITED' }]);

    const device = phoneApp();
    const { ticket } = data<{ ticket: string }>(await http().post('/api/v1/auth/mobile/phone/start').set(device).send({ phone }).expect(201));
    await http().post('/api/v1/auth/mobile/phone/verify').set(device).send({ ticket, code: '123456' }).expect(400);
    const me = data<SignedIn>(await http().post('/api/v1/auth/mobile/phone/verify').set(device).send({ ticket, code: '000000' }).expect(201));
    expect(me.user).toMatchObject({ email: null, role: 'STAFF', companyId });

    expect(data(await http().get('/api/v1/auth/mobile/staff-invitations').set(bearer(me.accessToken)).expect(200))).toEqual([]);
    await http().get('/api/v1/staff-logins').set(bearer(me.accessToken)).expect(403);
    await http().get('/api/v1/employees').set(bearer(me.accessToken)).expect(403);

    await http().post(`/api/v1/staff-logins/${id}/block`).set(bearer(owner)).expect(200);
    await http().get('/api/v1/auth/me').set(bearer(me.accessToken)).expect((res) => expect([401, 403]).toContain(res.status));
  });

  it("HR's code signs in, only in the HR app", async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = number();
    const id = await employee(phone);
    await invite([id]).expect(200);
    const { code } = data<{ code: string }>(await http().post(`/api/v1/staff-logins/${id}/code`).set(bearer(owner)).expect(200));
    await http().post('/api/v1/auth/mobile/staff-code').set(phoneApp('mobile-app')).send({ phone, code }).expect(400);
    const me = data<SignedIn>(await http().post('/api/v1/auth/mobile/staff-code').set(phoneApp()).send({ phone, code }).expect(201));
    expect(me.user.role).toBe('STAFF');
    await http().post('/api/v1/auth/mobile/staff-code').set(phoneApp()).send({ phone, code }).expect(400);
  });

  it('one phone per person: the second one waits, and the one it replaces hears why it was signed out', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = number();
    const id = await employee(phone);
    await invite([id]).expect(200);
    const signIn = async (device: Record<string, string>) => {
      const { ticket } = data<{ ticket: string }>(await http().post('/api/v1/auth/mobile/phone/start').set(device).send({ phone }).expect(201));
      return data<SignedIn>(await http().post('/api/v1/auth/mobile/phone/verify').set(device).send({ ticket, code: '000000' }).expect(201));
    };
    const start = (me: SignedIn, device: Record<string, string>) => http().get('/api/v1/hr-app/start').set({ ...device, ...bearer(me.accessToken) });
    const renew = (refreshToken: string, device: Record<string, string>) => http().post('/api/v1/auth/mobile/refresh').set(device).send({ refreshToken });

    const [first, second] = [phoneApp(), phoneApp()];
    const onFirst = await signIn(first);
    expect(data(await start(onFirst, first).expect(200))).toMatchObject({ employee: { id }, phone: { state: 'APPROVED' } });
    await http().get('/api/v1/hr-app/start').set(bearer(owner)).expect(400);
    const onSecond = await signIn(second);
    expect(data(await start(onSecond, second).expect(200))).toMatchObject({ phone: { state: 'WAITING' } });

    // The answer to a renewal got lost: the same token works again.
    await renew(onFirst.refreshToken, first).expect(201);
    const renewed = data<SignedIn>(await renew(onFirst.refreshToken, first).expect(201));

    const phones = data<{ id: string; state: string }[]>(await http().get(`/api/v1/staff-logins/${id}/phones`).set(bearer(owner)).expect(200));
    const waiting = phones.find((p) => p.state === 'WAITING')!.id;
    await http().post(`/api/v1/staff-logins/${id}/phones/${waiting}/approve`).set(bearer(onSecond.accessToken)).expect(403);
    await http().post(`/api/v1/staff-logins/${id}/phones/${waiting}/approve`).set(bearer(owner)).expect(200);
    expect((await renew(renewed.refreshToken, first).expect(401)).body.error.code).toBe('PHONE_SIGNED_OUT');
    expect((await start(renewed, first).expect(401)).body.error.code).toBe('PHONE_SIGNED_OUT');
    expect(data(await start(onSecond, second).expect(200))).toMatchObject({ phone: { state: 'APPROVED' } });

    // Signing out without a renewal token ends this phone only.
    await http().post('/api/v1/auth/mobile/logout').set({ ...second, ...bearer(onSecond.accessToken) }).send({}).expect(201);
    expect((await renew(onSecond.refreshToken, second).expect(401)).body.error.code).toBe('SIGNED_OUT');
    await http().get('/api/v1/auth/me').set(bearer(owner)).expect(200);
  });

  /**
   * The app reads `sub` (the person) and `cid` (the open company) of its access token, and compares both before it sends a
   * check-in that waited. Without one of them nothing can be sent: change this only together with the app.
   */
  it('every access token of the HR app names the person and the open company', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = number();
    const id = await employee(phone);
    await invite([id]).expect(200);
    const device = phoneApp();
    type Named = { sub?: string; cid?: string };
    const named = (res: request.Response): Named => {
      const { sub, cid } = JSON.parse(Buffer.from(data<SignedIn>(res).accessToken.split('.')[1], 'base64url').toString()) as Named;
      return { sub, cid };
    };
    const signIn = async (on: Record<string, string>) => {
      const { ticket } = data<{ ticket: string }>(await http().post('/api/v1/auth/mobile/phone/start').set(on).send({ phone }).expect(201));
      return http().post('/api/v1/auth/mobile/phone/verify').set(on).send({ ticket, code: '000000' }).expect(201);
    };

    // Joining, signing in again, and with the code HR shows.
    const joined = await signIn(device);
    const { userId: sub } = await prisma.employee.findUniqueOrThrow({ where: { id } });
    const here = { sub, cid: companyId };
    expect(sub).toEqual(expect.any(String));
    expect(named(joined)).toEqual(here);
    expect(named(await signIn(phoneApp()))).toEqual(here);
    const { code } = data<{ code: string }>(await http().post(`/api/v1/staff-logins/${id}/code`).set(bearer(owner)).expect(200));
    expect(named(await http().post('/api/v1/auth/mobile/staff-code').set(phoneApp()).send({ phone, code }).expect(201))).toEqual(here);

    const renew = (res: request.Response) => http().post('/api/v1/auth/mobile/refresh').set(device).send({ refreshToken: data<SignedIn>(res).refreshToken }).expect(201);
    const renewed = await renew(joined);
    expect(named(renewed)).toEqual(here);

    // With a password, as the Owner signs in.
    const { id: ownerId } = await prisma.user.findFirstOrThrow({ where: { email: `sj-owner-${tag}@e2e.local` } });
    const withPassword = await http().post('/api/v1/auth/mobile/login').set(phoneApp()).send({ email: `sj-owner-${tag}@e2e.local`, password: PASSWORD }).expect(201);
    expect(named(withPassword)).toEqual({ sub: ownerId, cid: companyId });

    // Joining another company, there and back, and renewing in each.
    const second = (await prisma.company.create({ data: { companyCode: `SK${tag}`, companyName: `Second ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 3600_000) } })).id;
    try {
      const there = { sub, cid: second };
      const { id: employeeId } = await prisma.employee.create({ data: { companyId: second, employeeCode: `SJ${++seq}`, name: `Person ${tag} ${seq}`, phone } });
      const invitation = await prisma.staffLogin.create({ data: { companyId: second, employeeId, phoneE164: `+91${phone}`, invitedById: ownerId, expiresAt: new Date(Date.now() + 24 * 3600_000) } });
      const asMe = (res: request.Response) => ({ ...device, ...bearer(data<SignedIn>(res).accessToken) });
      const refresh = (res: request.Response) => ({ refreshToken: data<SignedIn>(res).refreshToken });
      const inSecond = await http().post(`/api/v1/auth/mobile/staff-invitations/${invitation.id}/join`).set(asMe(renewed)).send(refresh(renewed)).expect(201);
      expect(named(inSecond)).toEqual(there);
      const again = await renew(inSecond);
      expect(named(again)).toEqual(there);
      const back = await http().post('/api/v1/auth/mobile/workspaces/switch').set(asMe(again)).send({ ...refresh(again), companyId }).expect(201);
      expect(named(back)).toEqual(here);
      expect(named(await renew(back))).toEqual(here);
    } finally {
      await prisma.companyMembership.deleteMany({ where: { companyId: second } });
      await prisma.session.updateMany({ where: { activeCompanyId: second }, data: { activeCompanyId: null } });
      await deleteTestCompanies(prisma, [second]);
    }
  });

  it('checks the input', async () => {
    if (!E2E_DB_ENABLED) return;
    await invite([]).expect(400);
    await invite(['not-an-id']).expect(400);
    await http().post('/api/v1/staff-logins/invite').send({ employeeIds: [randomUUID()] }).expect(401);
  });
});
