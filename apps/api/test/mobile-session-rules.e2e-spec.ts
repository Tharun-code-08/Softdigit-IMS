import { DEFAULT_REFRESH_EXPIRES, webSessionTtlMs } from '../src/common/auth/session-cookie';
import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, OnboardingStage, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

type MobileAuth = { accessToken: string; refreshToken: string; user: { onboardingStage?: string } };

const DAY = 24 * 3600_000;
const MINUTE = 60_000;

/**
 * Mobile roadmap A1 over real HTTP: sessions of the new phone app (X-Client: mobile-app +
 * X-Device-Id) slide 60 days from each refresh inside a 180-day maximum, ignore the workspace
 * idle timeout, are one per device and refresh only from that device. A lost refresh answer does
 * not sign the phone out, and an ended sign-in says why. Everything else (the installed app, the
 * desktop app, browsers) keeps the old rules.
 */
describe('Mobile session rules (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId: string;
  const created: string[] = [];
  const password = 'Ms-Mobile-Pass-2026!';
  const email = `ms-person-${randomUUID().slice(0, 8)}@e2e.local`;
  const previousRoles = process.env.MFA_REQUIRED_ROLES;
  jest.setTimeout(120_000);

  const appHeaders = (deviceId: string, extra: Record<string, string> = {}) => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, ...extra });
  const http = () => request(app.getHttpServer());
  const body = (res: request.Response) => unwrap<MobileAuth>(res.body) as MobileAuth;
  const login = (headers: Record<string, string> = {}, extra: Record<string, unknown> = {}) =>
    http().post('/api/v1/auth/mobile/login').set(headers).send({ email, password, ...extra });
  const refresh = (refreshToken: string, headers: Record<string, string> = {}) =>
    http().post('/api/v1/auth/mobile/refresh').set(headers).send({ refreshToken });
  const sidOf = (refreshToken: string): string => JSON.parse(Buffer.from(refreshToken.split('.')[1], 'base64url').toString()).sid;
  const expOf = (refreshToken: string): number => JSON.parse(Buffer.from(refreshToken.split('.')[1], 'base64url').toString()).exp * 1000;
  const sessionOf = (refreshToken: string) => prisma.session.findUniqueOrThrow({ where: { id: sidOf(refreshToken) } });
  const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThan(2 * MINUTE);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const tag = randomUUID().slice(0, 6).toUpperCase();
    const company = await prisma.company.create({ data: { companyCode: `MS${tag}`, companyName: `Mobile sessions ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * DAY) } });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `MS-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ms-${tag.toLowerCase()}@e2e.local` } });
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const person = await prisma.user.create({ data: { name: 'Mobile sessions person', email, passwordHash: await bcrypt.hash(password, 4), roleId: owner.id, shopId: shop.id } });
    userId = person.id;
  });

  afterEach(async () => {
    if (!app) return;
    process.env.MFA_REQUIRED_ROLES = '';
    await prisma.user.update({ where: { id: userId }, data: { onboardingStage: OnboardingStage.DONE, securityReturnStage: null } });
  });

  afterAll(async () => {
    if (previousRoles === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = previousRoles;
    if (!app) return;
    await prisma.session.deleteMany({ where: { userId } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('a phone-app sign-in records the app, the device and its name, and ends 60 days out', async () => {
    if (!E2E_DB_ENABLED) return;
    const auth = body(await login(appHeaders('device-aaaa-0001', { 'X-Device-Name': 'Pixel%208' })).expect(201));
    const session = await sessionOf(auth.refreshToken);
    expect(session).toMatchObject({ client: 'mobile-app', deviceId: 'device-aaaa-0001', deviceName: 'Pixel 8' });
    near(session.expiresAt!.getTime(), Date.now() + 60 * DAY);
    near(expOf(auth.refreshToken), session.expiresAt!.getTime());

    const list = unwrap<{ sessions: Array<{ id: string; client: string | null; deviceName: string | null }> }>(
      (await http().get('/api/v1/auth/sessions').set('Authorization', `Bearer ${auth.accessToken}`).expect(200)).body,
    );
    expect(list.sessions.find((s) => s.id === session.id)).toMatchObject({ client: 'mobile-app', deviceName: 'Pixel 8' });
  });

  it('each refresh moves the end date to 60 days from now', async () => {
    if (!E2E_DB_ENABLED) return;
    const headers = appHeaders('device-aaaa-0002');
    const auth = body(await login(headers).expect(201));
    await prisma.session.update({ where: { id: sidOf(auth.refreshToken) }, data: { createdAt: new Date(Date.now() - 10 * DAY), expiresAt: new Date(Date.now() + DAY) } });
    const refreshed = body(await refresh(auth.refreshToken, headers).expect(201));
    const session = await sessionOf(refreshed.refreshToken);
    near(session.expiresAt!.getTime(), Date.now() + 60 * DAY);
    near(expOf(refreshed.refreshToken), session.expiresAt!.getTime());
  });

  it('never past 180 days from the sign-in', async () => {
    if (!E2E_DB_ENABLED) return;
    const headers = appHeaders('device-aaaa-0003');
    const auth = body(await login(headers).expect(201));
    const signedIn = new Date(Date.now() - 150 * DAY);
    await prisma.session.update({ where: { id: sidOf(auth.refreshToken) }, data: { createdAt: signedIn } });
    const refreshed = body(await refresh(auth.refreshToken, headers).expect(201));
    near((await sessionOf(refreshed.refreshToken)).expiresAt!.getTime(), signedIn.getTime() + 180 * DAY);
  });

  it('60 days without use ends it', async () => {
    if (!E2E_DB_ENABLED) return;
    const headers = appHeaders('device-aaaa-0004');
    const auth = body(await login(headers).expect(201));
    await prisma.session.update({ where: { id: sidOf(auth.refreshToken) }, data: { expiresAt: new Date(Date.now() - MINUTE) } });
    await refresh(auth.refreshToken, headers).expect(401);
  });

  /** The workspace's idle limit (Security > Sessions); off by default since #662. */
  const setIdleLimit = async (hours: number | null) => {
    const companyId = created[0];
    if (hours === null) await prisma.companySetting.deleteMany({ where: { companyId, key: 'security.idleTimeoutHours' } });
    else await prisma.companySetting.upsert({ where: { companyId_key: { companyId, key: 'security.idleTimeoutHours' } }, create: { companyId, key: 'security.idleTimeoutHours', value: String(hours) }, update: { value: String(hours) } });
  };

  it('a workspace idle limit does not sign the phone app out (its lock protects it), but signs the old app out', async () => {
    if (!E2E_DB_ENABLED) return;
    await setIdleLimit(12);
    try {
      const headers = appHeaders('device-aaaa-0005');
      const phone = body(await login(headers).expect(201));
      const old = body(await login().expect(201));
      const longAgo = new Date(Date.now() - 13 * 3600_000);
      await prisma.session.updateMany({ where: { id: { in: [sidOf(phone.refreshToken), sidOf(old.refreshToken)] } }, data: { lastSeenAt: longAgo } });
      await refresh(phone.refreshToken, headers).expect(201);
      const refused = await refresh(old.refreshToken).expect(401);
      expect(JSON.stringify(refused.body)).toContain('without activity');
    } finally {
      await setIdleLimit(null);
    }
  });

  it('without a workspace limit, the old app stays signed in (sessions last until logout)', async () => {
    if (!E2E_DB_ENABLED) return;
    const old = body(await login().expect(201));
    await prisma.session.update({ where: { id: sidOf(old.refreshToken) }, data: { lastSeenAt: new Date(Date.now() - 30 * DAY) } });
    await refresh(old.refreshToken).expect(201);
  });

  it('a phone app that cannot lock (X-App-Lock: off) is signed out after 12 hours without use even with no workspace limit; with the lock on it is not', async () => {
    if (!E2E_DB_ENABLED) return;
    const headers = appHeaders('device-aaaa-0012');
    const unlocked = body(await login(headers).expect(201));
    const locked = body(await login(appHeaders('device-bbbb-0012')).expect(201));
    const longAgo = new Date(Date.now() - 13 * 3600_000);
    await prisma.session.updateMany({ where: { id: { in: [sidOf(unlocked.refreshToken), sidOf(locked.refreshToken)] } }, data: { lastSeenAt: longAgo } });
    const refused = await refresh(unlocked.refreshToken, { ...headers, 'X-App-Lock': 'off' }).expect(401);
    expect(JSON.stringify(refused.body)).toContain('12 hours without activity');
    await refresh(locked.refreshToken, appHeaders('device-bbbb-0012', { 'X-App-Lock': 'on' })).expect(201);
  });

  it('a phone app that cannot lock follows a longer workspace limit when one is set', async () => {
    if (!E2E_DB_ENABLED) return;
    await setIdleLimit(24);
    try {
      const headers = appHeaders('device-aaaa-0013');
      const unlocked = body(await login(headers).expect(201));
      await prisma.session.update({ where: { id: sidOf(unlocked.refreshToken) }, data: { lastSeenAt: new Date(Date.now() - 13 * 3600_000) } });
      const refreshed = body(await refresh(unlocked.refreshToken, { ...headers, 'X-App-Lock': 'off' }).expect(201));
      await prisma.session.update({ where: { id: sidOf(refreshed.refreshToken) }, data: { lastSeenAt: new Date(Date.now() - 25 * 3600_000) } });
      expect(JSON.stringify((await refresh(refreshed.refreshToken, { ...headers, 'X-App-Lock': 'off' }).expect(401)).body)).toContain('24 hours without activity');
    } finally {
      await setIdleLimit(null);
    }
  });

  it('signing in again on the same phone ends that phone’s old session only', async () => {
    if (!E2E_DB_ENABLED) return;
    const first = body(await login(appHeaders('device-aaaa-0006')).expect(201));
    const other = body(await login(appHeaders('device-bbbb-0006')).expect(201));
    const again = body(await login(appHeaders('device-aaaa-0006')).expect(201));
    expect((await sessionOf(first.refreshToken)).revokedAt).not.toBeNull();
    expect((await sessionOf(other.refreshToken)).revokedAt).toBeNull();
    expect((await sessionOf(again.refreshToken)).revokedAt).toBeNull();
  });

  it('the HR app keeps its own session: both phone apps stay signed in on one phone', async () => {
    const hr = { 'X-Client': 'hr-app', 'X-Device-Id': 'shared-phone-0001' };
    const stock = appHeaders('shared-phone-0001');
    const stockLogin = body(await login(stock));
    const hrLogin = body(await login(hr));
    expect(await sessionOf(hrLogin.refreshToken)).toMatchObject({ client: 'hr-app', deviceId: 'shared-phone-0001', revokedAt: null });
    expect((await refresh(stockLogin.refreshToken, stock)).status).toBeLessThan(300);
    expect((await refresh(hrLogin.refreshToken, hr)).status).toBeLessThan(300);
  });

  it('a refresh from another device, or without the app headers, ends the session', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = body(await login(appHeaders('device-aaaa-0007')).expect(201));
    await refresh(a.refreshToken, appHeaders('device-zzzz-0007')).expect(401);
    expect((await sessionOf(a.refreshToken)).revokedAt).not.toBeNull();

    const b = body(await login(appHeaders('device-aaaa-0008')).expect(201));
    await refresh(b.refreshToken).expect(401);
    expect((await sessionOf(b.refreshToken)).revokedAt).not.toBeNull();
  });

  it('the installed app and the desktop app (no X-Client) keep the browser session rule: it slides on each refresh (#662)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ttl = webSessionTtlMs(process.env.JWT_REFRESH_EXPIRES ?? DEFAULT_REFRESH_EXPIRES);
    const auth = body(await login({}, { deviceName: 'Office PC' }).expect(201));
    const session = await sessionOf(auth.refreshToken);
    expect(session).toMatchObject({ client: null, deviceId: null, deviceName: 'Office PC' });
    near(session.expiresAt!.getTime(), Date.now() + ttl);
    await prisma.session.update({ where: { id: session.id }, data: { expiresAt: new Date(Date.now() + DAY) } });
    const refreshed = body(await refresh(auth.refreshToken).expect(201));
    near((await sessionOf(refreshed.refreshToken)).expiresAt!.getTime(), Date.now() + ttl);
  });

  it('the app headers are ignored on a browser request', async () => {
    if (!E2E_DB_ENABLED) return;
    const auth = body(await login(appHeaders('device-aaaa-0009', { Origin: 'http://127.0.0.1:5200' })).expect(201));
    expect(await sessionOf(auth.refreshToken)).toMatchObject({ client: null, deviceId: null });
  });

  it('once the new token was used, an old one reused signs out every session of the person', async () => {
    if (!E2E_DB_ENABLED) return;
    const headers = appHeaders('device-aaaa-0010');
    const auth = body(await login(headers).expect(201));
    const elsewhere = body(await login(appHeaders('device-bbbb-0010')).expect(201));
    const refreshed = body(await refresh(auth.refreshToken, headers).expect(201));
    expect(refreshed.refreshToken).not.toBe(auth.refreshToken);
    const next = body(await refresh(refreshed.refreshToken, headers).expect(201));
    await refresh(auth.refreshToken, headers).expect(401);
    expect((await sessionOf(next.refreshToken)).revokedAt).not.toBeNull();
    expect((await sessionOf(elsewhere.refreshToken)).revokedAt).not.toBeNull();
  });

  it('a lost refresh answer signs nobody out: the replaced token works again on the same phone, for 72 hours', async () => {
    if (!E2E_DB_ENABLED) return;
    const headers = appHeaders('device-aaaa-0014');
    const auth = body(await login(headers).expect(201));
    const elsewhere = body(await login(appHeaders('device-bbbb-0014')).expect(201));
    await refresh(auth.refreshToken, headers).expect(201); // the answer that never arrived
    const got = body(await refresh(auth.refreshToken, headers).expect(201));
    expect((await sessionOf(got.refreshToken)).revokedAt).toBeNull();
    expect((await sessionOf(elsewhere.refreshToken)).revokedAt).toBeNull();

    await prisma.session.update({ where: { id: sidOf(auth.refreshToken) }, data: { refreshReplacedAt: new Date(Date.now() - 73 * 3600_000) } });
    await refresh(auth.refreshToken, headers).expect(401);
    expect((await sessionOf(got.refreshToken)).revokedAt).not.toBeNull();
  });

  it('a phone app whose sign-in ended hears why', async () => {
    if (!E2E_DB_ENABLED) return;
    const headers = appHeaders('device-aaaa-0015');
    const codeOf = (res: request.Response) => (res.body as { error: { code: string } }).error.code;

    const revoked = body(await login(headers).expect(201));
    await prisma.session.update({ where: { id: sidOf(revoked.refreshToken) }, data: { revokedAt: new Date() } });
    expect(codeOf(await refresh(revoked.refreshToken, headers).expect(401))).toBe('SIGNED_OUT');
    // Another phone that holds the token is told nothing.
    expect(codeOf(await refresh(revoked.refreshToken, appHeaders('device-zzzz-0015')).expect(401))).toBe('UNAUTHORIZED');

    const over = body(await login(headers).expect(201));
    await prisma.session.update({ where: { id: sidOf(over.refreshToken) }, data: { expiresAt: new Date(Date.now() - MINUTE) } });
    expect(codeOf(await refresh(over.refreshToken, headers).expect(401))).toBe('SIGNED_OUT');
  });

  it('two-step set-up: older apps get the message, an app that can set it up gets a set-up-only session', async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = 'OWNER';
    const refused = await login(appHeaders('device-aaaa-0011')).expect(403);
    expect(JSON.stringify(refused.body)).toContain('ONBOARDING_INCOMPLETE');

    const auth = body(await login(appHeaders('device-aaaa-0011', { 'X-Client-Capabilities': 'onboarding' })).expect(201));
    expect(auth.user.onboardingStage).toBe(OnboardingStage.SECURITY);
    const bearer = { Authorization: `Bearer ${auth.accessToken}` };
    await http().get('/api/v1/auth/mfa/status').set(bearer).expect(200);
    const blocked = await http().get('/api/v1/shops').set(bearer).expect(403);
    expect(JSON.stringify(blocked.body)).toContain('ONBOARDING_INCOMPLETE');
    // Its refresh keeps working while set-up is pending; without the capability it does not.
    const refreshed = body(await refresh(auth.refreshToken, appHeaders('device-aaaa-0011', { 'X-Client-Capabilities': 'onboarding' })).expect(201));
    await refresh(refreshed.refreshToken, appHeaders('device-aaaa-0011')).expect(403);
  });
});
