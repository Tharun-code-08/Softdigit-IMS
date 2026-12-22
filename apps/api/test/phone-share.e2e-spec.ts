import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { authed, login, unwrap } from './helpers/e2e-http';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const PASSWORD = 'Pl-Share-Pass-2026!';
const CODE = '000000';
const DAY = 864e5;
type Who = 'first' | 'second' | 'third';
type Item = { id: string; status: string; phone: string; inUse: boolean; requester: { email: string; workspaces: string[] }; holders: { email: string }[] };

/**
 * One mobile number on two accounts, each in its own workspace, over real HTTP (local test provider): the second
 * account waits for the platform admin's approval, never gets a code before it, signing in by number keeps opening
 * the first, and there is no third.
 */
describe('A mobile number shared by two accounts with platform approval (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const created: string[] = [];
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const digits = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const phone = `+91${digits}`;
  const people = {} as Record<Who, { id: string; email: string; bearer: { Authorization: string } }>;
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(180_000);

  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const http = () => request(app.getHttpServer());
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const message = (res: request.Response) => JSON.stringify(res.body);
  const phoneApp = (who: Who) => ({ ...people[who].bearer, 'X-Client': 'mobile-app', 'X-Device-Id': `device-share-${who}-${tag.toLowerCase()}` });
  const row = (who: Who) => asSystem(() => prisma.user.findUniqueOrThrow({ where: { id: people[who].id } }));
  const freshCodes = () => asSystem(() => prisma.phoneVerification.deleteMany({ where: { phoneE164: phone } }));
  const codesSentTo = (who: Who) => asSystem(() => prisma.phoneVerification.count({ where: { userId: people[who].id } }));
  const setupStart = (who: Who) => http().post('/api/v1/auth/mfa/settings/phone/start').set(people[who].bearer).send({ phone: digits });
  const turnOnMobileCodes = async (who: Who) => {
    const started = data<{ token: string }>(await setupStart(who).expect(201));
    await http().post('/api/v1/auth/mfa/settings/phone/verify').set(people[who].bearer).send({ token: started.token, phone: digits, code: CODE }).expect(201);
  };
  const admin = async () => authed(app, (await login(app)).accessToken);
  const listed = async () => data<{ items: Item[]; pending: number }>(await (await admin()).get('/api/v1/platform/phone-requests').expect(200));
  const mine = async (who: Who) => (await listed()).items.filter((i) => i.requester.email === people[who].email);
  /** The account a number sign-in would open: the one its code was made for. */
  const signsInAs = async () => {
    await freshCodes();
    await http().post('/api/v1/auth/mobile/phone/start').set({ 'X-Client': 'mobile-app', 'X-Device-Id': `device-signin-${randomUUID().slice(0, 8)}` }).send({ phone: digits }).expect(201);
    const sent = await asSystem(() => prisma.phoneVerification.findFirstOrThrow({ where: { phoneE164: phone, purpose: 'SIGN_IN' }, orderBy: { sentAt: 'desc' } }));
    return (Object.keys(people) as Who[]).find((who) => people[who].id === sent.userId) ?? null;
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const key of ['OTP_PROVIDER', 'OTP_DUMMY_CODE', 'MFA_REQUIRED_ROLES', 'PLATFORM_ADMIN_EMAILS']) saved[key] = process.env[key];
    process.env.OTP_PROVIDER = 'dummy';
    process.env.OTP_DUMMY_CODE = CODE;
    process.env.MFA_REQUIRED_ROLES = '';
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);

    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    for (const who of ['first', 'second', 'third'] as const) {
      const code = `${who.slice(0, 2).toUpperCase()}${tag}`;
      const company = await asSystem(() => prisma.company.create({ data: { companyCode: code, companyName: `Share ${who} ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * DAY) } }));
      created.push(company.id);
      const shop = await asSystem(() => prisma.shop.create({ data: { companyId: company.id, shopNumber: code, shopName: `Shop ${who}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `${code.toLowerCase()}@e2e.local` } }));
      const email = `share-${who}-${tag.toLowerCase()}@e2e.local`;
      const person = await asSystem(async () => prisma.user.create({ data: { name: `Share ${who}`, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: owner.id, shopId: shop.id } }));
      const tokens = data<{ accessToken: string }>(await http().post('/api/v1/auth/mobile/login').send({ email, password: PASSWORD }).expect(201));
      people[who] = { id: person.id, email, bearer: { Authorization: `Bearer ${tokens.accessToken}` } };
    }
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    jest.restoreAllMocks();
    if (!app) return;
    const ids = Object.values(people).map((p) => p.id);
    await asSystem(async () => {
      await prisma.phoneShareRequest.deleteMany({ where: { userId: { in: ids } } });
      await prisma.phoneVerification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { phoneE164: phone }] } });
      await prisma.authChallenge.deleteMany({ where: { userId: { in: ids } } });
      await prisma.userBackupCode.deleteMany({ where: { userId: { in: ids } } });
      await prisma.trustedMfaDevice.deleteMany({ where: { userId: { in: ids } } });
      await prisma.session.deleteMany({ where: { userId: { in: ids } } });
      await prisma.user.updateMany({ where: { id: { in: ids } }, data: { phoneE164: null, phoneShared: false, phoneVerifiedAt: null } });
      await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('gives the first account the number as before', async () => {
    if (!E2E_DB_ENABLED) return;
    await turnOnMobileCodes('first');
    expect(await row('first')).toMatchObject({ phoneE164: phone, phoneShared: false, mfaEnabled: true, mfaMethod: 'SMS' });
  });

  it('asks the second account to wait: no code is sent, and one request is recorded however often it tries', async () => {
    if (!E2E_DB_ENABLED) return;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const refused = await setupStart('second').expect(409);
      // The website reads exactly this to show a waiting note instead of an error.
      expect(refused.body.error.code).toBe('NUMBER_NEEDS_APPROVAL');
      expect(refused.body.error.message).toContain('has to approve');
    }
    const viaPhoneApp = await http().post('/api/v1/me/phone/start').set(phoneApp('second')).send({ phone: digits }).expect(409);
    expect(message(viaPhoneApp)).toContain('NUMBER_NEEDS_APPROVAL');
    expect(await codesSentTo('second')).toBe(0);
    expect((await row('second')).phoneE164).toBeNull();
    expect(await mine('second')).toMatchObject([{ status: 'PENDING', inUse: false, phone: `+91••••••${digits.slice(-4)}`, holders: [{ email: people.first.email }], requester: { workspaces: [`Share second ${tag}`] } }]);
  });

  it('keeps the list and the decision to platform admins', async () => {
    if (!E2E_DB_ENABLED) return;
    const [request_] = await mine('second');
    await http().get('/api/v1/platform/phone-requests').set(people.second.bearer).expect(403);
    await http().post(`/api/v1/platform/phone-requests/${request_.id}/approve`).set(people.second.bearer).send({ reason: 'let me in' }).expect(403);
    await (await admin()).post(`/api/v1/platform/phone-requests/${request_.id}/approve`).send({}).expect(400);
    expect((await mine('second'))[0].status).toBe('PENDING');
  });

  it('after approval the second account turns on codes to the same number, and both get them', async () => {
    if (!E2E_DB_ENABLED) return;
    const [request_] = await mine('second');
    const decided = data<{ status: string; changed: boolean }>(await (await admin()).post(`/api/v1/platform/phone-requests/${request_.id}/approve`).send({ reason: 'Same owner, second shop' }).expect(201));
    expect(decided).toMatchObject({ status: 'APPROVED', changed: true });
    const trail = await asSystem(() => prisma.platformAuditLog.findMany({ where: { platformAction: 'platform_phone_request_approve', entityId: request_.id } }));
    expect(trail).toHaveLength(1);
    // And the requester's own workspace sees it, read in its own scope (row-level security on).
    const companyId = created[1];
    const copies = await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () =>
      prisma.auditLog.findMany({ where: { companyId, entityType: 'PhoneShareRequest', entityId: request_.id } }),
    );
    expect(copies).toHaveLength(1);

    await freshCodes();
    await turnOnMobileCodes('second');
    expect(await row('second')).toMatchObject({ phoneE164: phone, phoneShared: true, mfaEnabled: true, mfaMethod: 'SMS' });
    expect(await row('first')).toMatchObject({ phoneE164: phone, phoneShared: false });

    for (const who of ['first', 'second'] as const) {
      await freshCodes();
      const challenge = data<{ codeSent: boolean; challengeToken: string }>(await http().post('/api/v1/auth/mobile/login').send({ email: people[who].email, password: PASSWORD }).expect(201));
      expect(challenge.codeSent).toBe(true);
      await http().post('/api/v1/auth/mobile/mfa/login/verify').send({ challengeToken: challenge.challengeToken, code: CODE }).expect(201);
    }

    // In use: the decision can no longer change.
    expect((await mine('second'))[0].inUse).toBe(true);
    const late = await (await admin()).post(`/api/v1/platform/phone-requests/${request_.id}/reject`).send({ reason: 'changed my mind' }).expect(409);
    expect(message(late)).toContain('already uses');
  });

  it('signs in by number as the first account, and never lets a third account take the number', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await signsInAs()).toBe('first');
    expect(message(await setupStart('third').expect(409))).toContain('already on two accounts');
    expect(await mine('third')).toHaveLength(0);
    // The database holds the same line, whatever the code does.
    for (const phoneShared of [false, true]) {
      await expect(asSystem(() => prisma.user.update({ where: { id: people.third.id }, data: { phoneE164: phone, phoneShared } }))).rejects.toMatchObject({ code: 'P2002' });
    }
  });

  it('passes number sign-in to the second account only when the first no longer has it; a rejected account is told so', async () => {
    if (!E2E_DB_ENABLED) return;
    await asSystem(() => prisma.user.update({ where: { id: people.first.id }, data: { phoneE164: null, phoneShared: false, phoneVerifiedAt: null, mfaEnabled: false, mfaMethod: null } }));
    expect(await signsInAs()).toBe('second');

    await freshCodes();
    expect(message(await setupStart('third').expect(409))).toContain('NUMBER_NEEDS_APPROVAL');
    const [request_] = await mine('third');
    // While no other account has the number there is nothing to decide, so it is not listed.
    await asSystem(() => prisma.user.update({ where: { id: people.second.id }, data: { phoneE164: null } }));
    expect(await mine('third')).toHaveLength(0);
    await asSystem(() => prisma.user.update({ where: { id: people.second.id }, data: { phoneE164: phone } }));
    await (await admin()).post(`/api/v1/platform/phone-requests/${request_.id}/reject`).send({ reason: 'Not the same owner' }).expect(201);
    expect(message(await setupStart('third').expect(409))).toContain('did not approve');
    expect(await codesSentTo('third')).toBe(0);

    // A later yes puts it beside the second, which counts as the number's first from then on.
    await (await admin()).post(`/api/v1/platform/phone-requests/${request_.id}/approve`).send({ reason: 'Owner confirmed by phone' }).expect(201);
    await freshCodes();
    await turnOnMobileCodes('third');
    expect(await row('third')).toMatchObject({ phoneE164: phone, phoneShared: true });
    expect(await row('second')).toMatchObject({ phoneE164: phone, phoneShared: false });
    expect(await signsInAs()).toBe('second');
  });
});
