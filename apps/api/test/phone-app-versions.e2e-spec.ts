import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PHONE_ABILITIES } from '../src/modules/me-config/phone-abilities';
import { MIN_VERSIONS_KEY, PHONE_SWITCHES_KEY, PlatformReleasesService } from '../src/modules/platform-notifications/platform-releases.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { authed, login, unwrap } from './helpers/e2e-http';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const PASSWORD = 'Phone-Versions-2026!';

type SignedIn = { accessToken: string; refreshToken: string };

/**
 * The phone app (X-Client: mobile-app) over real HTTP: a build below the minimum the platform admin set is told to
 * update, the sections the admin switched off are named to the build that asks, and a phone registers with its version
 * also without a push token. The website and the HR app see no change.
 */
describe('Phone app: minimum version, switched-off sections, registration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId: string;
  let companyId: string;
  let otherCompanyId: string;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const email = `pv-owner-${tag}@e2e.local`;
  const deviceId = `pv-phone-${tag}`;
  const created: string[] = [];
  const previous = { allowlist: process.env.PLATFORM_ADMIN_EMAILS, roles: process.env.MFA_REQUIRED_ROLES };
  jest.setTimeout(180_000);

  const sys = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const http = () => request(app.getHttpServer());
  const phone = (version?: string): Record<string, string> => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, ...(version ? { 'X-App-Version': version } : {}) });
  const options = (headers: Record<string, string>) => http().get('/api/v1/auth/mobile/sign-in-options').set(headers);
  const signIn = async (version: string) => unwrap<SignedIn>((await http().post('/api/v1/auth/mobile/login').set(phone(version)).send({ email, password: PASSWORD }).expect(201)).body);
  const admin = async () => authed(app, (await login(app)).accessToken);
  const setAndroidMinimum = async (android: string) => {
    await (await admin()).put('/api/v1/platform/ops/min-versions').send({ android, reason: 'Old builds save wrong records', requestId: randomUUID() }).expect(200);
  };
  const setSwitches = async (switches: { section: string; below?: string | null }[]) => {
    await (await admin()).put('/api/v1/platform/ops/phone-switches').send({ switches, reason: 'A section is broken', requestId: randomUUID() }).expect(200);
  };
  const clear = async () => {
    await sys(() => prisma.systemSetting.deleteMany({ where: { key: { in: [MIN_VERSIONS_KEY, PHONE_SWITCHES_KEY] } } }));
    app.get(PlatformReleasesService).forgetPhoneRules();
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);

    const newCompany = async (code: string) => {
      const company = await prisma.company.create({ data: { companyCode: `${code}${tag}`.toUpperCase(), companyName: `Phone versions ${code} ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } });
      created.push(company.id);
      return company.id;
    };
    companyId = await newCompany('PV');
    otherCompanyId = await newCompany('PW');
    const shop = await prisma.shop.create({ data: { companyId, shopNumber: `PV-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `pv-shop-${tag}@e2e.local` } });
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    userId = (await prisma.user.create({ data: { name: 'Phone versions owner', email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: owner.id, shopId: shop.id } })).id;
    await clear();
  });

  afterEach(async () => {
    if (app) await clear();
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previous.allowlist;
    process.env.MFA_REQUIRED_ROLES = previous.roles;
    jest.restoreAllMocks();
    if (!app) return;
    await prisma.user.deleteMany({ where: { email } }).catch(() => undefined);
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('turns away phone builds below the minimum, and nothing else', async () => {
    if (!E2E_DB_ENABLED) return;
    const signedIn = await signIn('2.0.0');
    await setAndroidMinimum('2.0.0');

    for (const version of ['1.9.9+12', undefined]) {
      const refused = await options(phone(version)).expect(426);
      expect(refused.body.error).toMatchObject({ code: 'APP_TOO_OLD', details: { minVersion: '2.0.0' } });
    }
    await options(phone('2.0.0+13')).expect(200);
    // The website, the HR app and a caller that names no app.
    await options({ ...phone('1.0.0'), Origin: 'https://app.example.com' }).expect(200);
    await options({ 'X-Client': 'hr-app', 'X-Device-Id': deviceId, 'X-App-Version': '1.0.0' }).expect(200);
    await options({}).expect(200);

    const asked = await http().get('/api/v1/app/minimum-version').set(phone('1.0.0')).expect(200);
    expect(asked.body.data).toEqual({ android: '2.0.0', ios: null, desktop: null, phoneOff: [] });
    await http().post('/api/v1/auth/mobile/logout').set({ ...phone('1.0.0'), Authorization: `Bearer ${signedIn.accessToken}` }).send({ refreshToken: signedIn.refreshToken }).expect(201);

    await setAndroidMinimum('');
    await options(phone()).expect(200);
  });

  it('signs a build that is too old out on the server, also when its access token has run out', async () => {
    if (!E2E_DB_ENABLED) return;
    const signedIn = await signIn('2.0.0');
    await setAndroidMinimum('2.0.0');
    // The same access token with its time over.
    const jwt = new JwtService();
    const claims = jwt.decode(signedIn.accessToken) as Record<string, unknown>;
    delete claims.iat;
    delete claims.exp;
    const expired = jwt.sign(claims, { secret: process.env.JWT_SECRET!, expiresIn: -10 });
    const old = (token: string) => ({ ...phone('1.0.0'), Authorization: `Bearer ${token}` });
    const signOut = (token: string) => http().post('/api/v1/auth/mobile/logout').set(old(token)).send({ refreshToken: signedIn.refreshToken });
    const renew = (token: string, refreshToken: string) => http().post('/api/v1/auth/mobile/refresh').set(old(token)).send({ refreshToken });

    await signOut(expired).expect(401);
    const renewed = unwrap<SignedIn>((await renew(expired, signedIn.refreshToken).expect(201)).body);
    // As the phone does it: the same body again, under the new access token.
    await signOut(renewed.accessToken).expect(201);
    await renew(renewed.accessToken, renewed.refreshToken).expect(401);
  });

  it('names the switched-off sections to the phone build that asks, and to no one else', async () => {
    if (!E2E_DB_ENABLED) return;
    const signedIn = await signIn('2.4.0');
    const config = (headers: Record<string, string>) => http().get('/api/v1/me/config').set({ ...headers, Authorization: `Bearer ${signedIn.accessToken}` });
    const offIn = (res: request.Response) => unwrap<{ phoneOff?: string[] }>(res.body).phoneOff;
    const web = await config({}).expect(200);
    expect(unwrap<object>(web.body)).not.toHaveProperty('phoneOff');

    await setSwitches([{ section: 'sign-up' }, { section: 'pos', below: '2.5.0' }]);
    // An installed build from before versions were sent gets the same answer as the website, field for field.
    const unversioned = await config(phone()).expect(200);
    expect(unwrap<object>(unversioned.body)).not.toHaveProperty('phoneOff');
    expect(unversioned.headers.etag).toBe(web.headers.etag);
    // The plan in words goes the same way: to a build that names its version, and to nobody else.
    expect(unwrap<object>(web.body)).not.toHaveProperty('plan');
    expect(unwrap<object>(unversioned.body)).not.toHaveProperty('plan');
    const named = unwrap<{ plan?: Record<string, unknown>; serverCan?: string[] }>((await config(phone('2.4.0')).expect(200)).body);
    const planned = named.plan;
    expect(planned).toMatchObject({ state: 'active', reason: null, limits: expect.any(Object), usage: { branches: 1 } });
    expect(typeof planned?.name).toBe('string');
    expect(planned?.validUntil).toEqual(expect.any(String));
    // So does what this server can do that an older one cannot; the list is sent even when it is empty.
    expect(unwrap<object>(web.body)).not.toHaveProperty('serverCan');
    expect(unwrap<object>(unversioned.body)).not.toHaveProperty('serverCan');
    expect(named.serverCan).toEqual([...PHONE_ABILITIES]);
    const publicOff = async (query: string, headers: Record<string, string> = {}) => offIn(await http().get(`/api/v1/app/minimum-version${query}`).set(headers).expect(200));
    expect(await publicOff('?version=2.4.0')).toEqual(['pos', 'sign-up']);
    expect(await publicOff('?version=2.5.0%2B7')).toEqual(['sign-up']);
    expect(await publicOff('?version=2.5.0+7')).toEqual(['sign-up']);
    expect(await publicOff('', { 'X-App-Version': '2.5.0' })).toEqual(['sign-up']);
    expect(await publicOff('')).toEqual(['pos', 'sign-up']);

    const old = await config(phone('2.4.0')).expect(200);
    expect(offIn(old)).toEqual(['pos', 'sign-up']);
    expect(offIn(await config(phone('2.5.0')).expect(200))).toEqual(['sign-up']);
    await config({ ...phone('2.4.0'), 'If-None-Match': old.headers.etag }).expect(304);

    await setSwitches([]);
    expect(offIn(await config({ ...phone('2.4.0'), 'If-None-Match': old.headers.etag }).expect(200))).toEqual([]);
    // The website's answer is the same as before any switch.
    expect((await config({}).expect(200)).headers.etag).toBe(web.headers.etag);

    await (await admin()).put('/api/v1/platform/ops/phone-switches').send({ switches: [{ section: 'till' }], reason: 'No such section', requestId: randomUUID() }).expect(400);
  });

  it('registers a phone without a push token, with its version and build, in the workspace the person is in', async () => {
    if (!E2E_DB_ENABLED) return;
    const signedIn = await signIn('2.0.0');
    const auth = { ...phone('2.0.0'), Authorization: `Bearer ${signedIn.accessToken}` };
    const register = (body: Record<string, string>) => http().post('/api/v1/devices/register').set(auth).send({ deviceId, deviceName: 'Pixel 8', platform: 'ANDROID', ...body });
    const row = () => sys(() => prisma.deviceRegistration.findFirstOrThrow({ where: { userId, deviceId } }));
    const pushToken = `ExponentPushToken[pv-${tag}-0000000000]`;

    await register({ appVersion: '2.0.0', buildNumber: '14' }).expect(201);
    expect(await row()).toMatchObject({ appVersion: '2.0.0+14', pushToken: null, companyId });
    await register({ pushToken, appVersion: '2.0.0+14' }).expect(201);
    // No version in the body: the one the request carries. No token: the stored one stays.
    await register({}).expect(201);
    expect(await row()).toMatchObject({ appVersion: '2.0.0', pushToken });

    // The row was made in another of the person's workspaces.
    await sys(() => prisma.deviceRegistration.updateMany({ where: { userId, deviceId }, data: { companyId: otherCompanyId } }));
    await register({ appVersion: '2.0.1' }).expect(201);
    expect(await row()).toMatchObject({ companyId, appVersion: '2.0.1', pushToken });
  });
});
